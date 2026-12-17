import { randomUUID } from "node:crypto";
import { istDateKey } from "@/lib/attendance/istTime";
import { withLiveApprovers } from "./approvers";
import { GatePassError } from "./errors";
import type { GatePassDeps, Recipient } from "./ports";
import {
  capacityOf, checkEligibility, checkPeriods, checkRemark, gatePassActionSchema, gatePassInputSchema, hasStarted, isExpired, lockedPeriodsAfter,
  parseOrThrow, nextStatus, type ActorFacts,
} from "./rules";
import type { ActingUser, GatePass, GatePassAction, GatePassCapacity } from "./types";

// Use-cases: raise a pass, and decide / cancel / revoke one. Orchestration only - the rules
// are in rules.ts and everything that touches a database is behind the ports. The attendance
// lock rides on the store's own transaction (UpdateOutcome.lock), so it is never best-effort.

const AUDIT: Record<GatePassAction | "CREATE", string> = {
  CREATE: "GATE_PASS_REQUESTED", APPROVE: "GATE_PASS_APPROVED", REJECT: "GATE_PASS_REJECTED", CANCEL: "GATE_PASS_CANCELLED", REVOKE: "GATE_PASS_REVOKED",
};

/** A student raises a pass for themselves, for today. */
export async function createPass(deps: GatePassDeps, user: ActingUser, raw: unknown): Promise<GatePass> {
  const input = parseOrThrow(gatePassInputSchema, raw);
  const now = deps.clock.now();
  const passDate = istDateKey(now);

  const student = await deps.directory.studentByUid(user.collegeId, user.uid);
  if (!student) throw new GatePassError("INVALID", "Your login isn't linked to a student record yet. Contact your College Office.");
  checkEligibility(student);
  // The section's owner also tells us the course, whose timing holds the periods. The cheap checks come first, so a bad
  // request is refused before the calendar is read.
  const owner = await deps.directory.ownerOfSection(user.collegeId, student);
  const timings = await deps.directory.periodTimings(user.collegeId, owner.courseId, student.year);
  if (!timings?.length) throw new GatePassError("INVALID", "College timings are not set for your class yet. Contact your College Office.");
  const periods = checkPeriods(input.periods, timings, now);
  if (!(await deps.directory.isClassDay(user.collegeId, passDate, student))) throw new GatePassError("INVALID", "Today is not a class day.");

  const inchargeUid = owner.inchargeUid && owner.inchargeUid !== user.uid ? owner.inchargeUid : undefined;
  const mentorUid = student.mentorUid && student.mentorUid !== user.uid ? student.mentorUid : undefined;
  const hodUids = (await deps.directory.hodUidsOf(user.collegeId, owner.department, student.year, owner.courseId)).filter((u) => u !== user.uid);
  // A request is never left with nobody who can decide it.
  if (!inchargeUid && !mentorUid && hodUids.length === 0) {
    throw new GatePassError("NO_APPROVER", "Unable to raise a gate pass: no approver is available. Contact the College Office.");
  }

  const at = now.toISOString();
  const pass: GatePass = {
    id: randomUUID(), collegeId: user.collegeId,
    studentId: student.id, studentUid: user.uid, studentName: student.name, rollNumber: student.rollNumber,
    ...(student.photoUrl ? { photoUrl: student.photoUrl } : {}),
    department: owner.department, ...(student.courseName ? { courseName: student.courseName } : {}),
    year: student.year, section: student.section,
    reason: input.reason, passDate, fromTime: periods[0].startTime, toTime: periods[periods.length - 1].endTime, periods,
    ...(input.graceMinutes ? { graceMinutes: input.graceMinutes, requestedGraceMinutes: input.graceMinutes } : {}),
    status: "PENDING",
    approverUids: Array.from(new Set([inchargeUid, mentorUid].filter((u): u is string => !!u))),
    ...(inchargeUid ? { inchargeUid } : {}), ...(mentorUid ? { mentorUid } : {}),
    history: [{ action: "CREATE", at, actorUid: user.uid, actorName: user.name }],
    version: 1, createdAt: at, updatedAt: at,
  };
  await deps.store.create(user.collegeId, pass); // throws CONFLICT when the student already has a pass today

  await afterCommit(deps, user, pass, "CREATE");
  const recipients: Recipient[] = [
    ...hodUids.map((uid): Recipient => ({ uid, capacity: "HOD" })),
    ...(inchargeUid ? [{ uid: inchargeUid, capacity: "CLASS_INCHARGE" as const }] : []),
    ...(mentorUid ? [{ uid: mentorUid, capacity: "MENTOR" as const }] : []),
  ];
  await swallow(() => deps.notifier.passRaised(pass, recipients));
  return pass;
}

/** Approve, reject, cancel or revoke. The stored pass is re-checked inside the store's transaction, so a second decision loses. */
export async function decide(deps: GatePassDeps, user: ActingUser, id: string, raw: unknown): Promise<GatePass> {
  const { action, remark, graceMinutes } = parseOrThrow(gatePassActionSchema, raw);
  const stored = await deps.store.get(user.collegeId, id);
  // The same answer for "doesn't exist" and "not yours", so ids can't be probed.
  if (!stored) throw new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");

  const seen = await withLiveApprovers(deps.directory, user.collegeId, stored);
  const facts: ActorFacts = { uid: user.uid, headsDepartment: user.roles.includes("HOD") && (await deps.directory.heads(user.collegeId, user.uid, seen.department, seen.year)) };
  const capacity = capacityOf(seen, facts);
  const isOwner = seen.studentUid === user.uid;
  if (!isOwner && !capacity) throw new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
  if (action === "CANCEL" ? !isOwner : !capacity) throw new GatePassError("FORBIDDEN", "You can't do this on this gate pass.");
  checkRemark(action, remark);

  const now = deps.clock.now();
  const at = now.toISOString();
  const saved = await deps.store.update(user.collegeId, id, (current) => {
    // An expired pass can still be cancelled or revoked (closed for the record); it can't be decided.
    if (action !== "CANCEL" && action !== "REVOKE" && isExpired(current, now)) {
      throw new GatePassError("EXPIRED", current.periods?.length && current.status === "PENDING" && hasStarted(current, now)
        ? "The first period has already started, so this request can no longer be decided. The student can raise a new pass."
        : "This pass has expired.");
    }
    // A withdrawal or revoke part-way through only releases the periods that have not started: the ones already under way
    // or over stay locked Absent (see lockedPeriodsAfter).
    const status = nextStatus(current.status, action);
    const decided = action !== "CANCEL" && capacity ? { decidedBy: { uid: user.uid, name: user.name, capacity: capacity as GatePassCapacity }, decidedAt: at } : {};
    const lock = lockedPeriodsAfter(current, action, now);
    return {
      assignPassNumber: action === "APPROVE",
      ...(lock ? { lock } : {}),
      next: {
        // The approver accepts the student's grace as asked, or sets their own (0 removes it; no key is ever stored as undefined).
        ...(action === "APPROVE" && graceMinutes !== undefined ? withGrace(current, graceMinutes) : current),
        status, ...decided, ...(remark ? { remark } : {}), updatedAt: at,
        history: [...current.history, {
          action, at, actorUid: user.uid, actorName: user.name, ...(remark ? { remark } : {}),
          ...(action === "APPROVE" && graceMinutes !== undefined && graceMinutes !== (current.graceMinutes ?? 0) ? { remark: `Grace changed from ${current.graceMinutes ?? 0} to ${graceMinutes} min` } : {}),
        }],
      },
    };
  });

  await afterCommit(deps, user, saved, action);
  await swallow(() => deps.notifier.passDecided(saved, action));
  return saved;
}

function withGrace(pass: GatePass, minutes: number): GatePass {
  const next = { ...pass };
  if (minutes > 0) next.graceMinutes = minutes; else delete next.graceMinutes;
  return next;
}

function afterCommit(deps: GatePassDeps, user: ActingUser, pass: GatePass, action: GatePassAction | "CREATE") {
  // The audit trail never holds the free-text reason - only who, when and which window.
  return swallow(() => deps.audit.record(user.collegeId, {
    action: AUDIT[action], performedBy: user.uid, performedByName: user.name, targetId: pass.id,
    details: { studentId: pass.studentId, passDate: pass.passDate, fromTime: pass.fromTime, toTime: pass.toTime, ...(pass.periods?.length ? { periods: pass.periods.map((p) => p.period) } : {}) },
  }));
}

/** Audit and notification are best effort: a failure there never undoes a decision that is already saved. */
async function swallow(run: () => Promise<void>) {
  try { await run(); } catch (err) { console.error("[gate-passes] after-commit step failed", err); }
}
