import { randomUUID } from "node:crypto";
import { istDateKey } from "@/lib/attendance/istTime";
import { permittedOf, withLiveApprovers } from "./approvers";
import { GatePassError } from "./errors";
import type { ApproverDirectory, GatePassDeps, Recipient } from "./ports";
import {
  capacityOf, checkEligibility, checkPeriods, checkRemark, gatePassActionSchema, gatePassInputSchema, expireIfDue, hasStarted, isExpired,
  lockedPeriodsAfter, monthDatesUpTo, parseOrThrow, nextStatus, SYSTEM_ACTOR, wasUsed, type ActorFacts,
} from "./rules";
import type { ActingUser, GatePass, GatePassAction, GatePassCapacity } from "./types";
import { upToDate } from "./upToDate";

// Use-cases: raise a pass, and decide / cancel / revoke one. Orchestration only - the rules
// are in rules.ts and everything that touches a database is behind the ports. The attendance
// lock rides on the store's own transaction (UpdateOutcome.lock), so it is never best-effort.

const AUDIT: Record<GatePassAction | "CREATE" | "EXPIRE" | "UPDATE", string> = {
  CREATE: "GATE_PASS_REQUESTED", APPROVE: "GATE_PASS_APPROVED", REJECT: "GATE_PASS_REJECTED", CANCEL: "GATE_PASS_CANCELLED", REVOKE: "GATE_PASS_REVOKED", EXPIRE: "GATE_PASS_EXPIRED", UPDATE: "GATE_PASS_UPDATED",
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
  const timings = await deps.directory.periodTimings(user.collegeId, owner.courseId, student.year, { fresh: true });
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

  // Two facts the approver decides with: earlier passes this month, and the periods an approved permission already covers.
  const [thisMonth, permissionPeriods] = await Promise.all([
    deps.store.listByStudentOn(user.collegeId, user.uid, monthDatesUpTo(passDate)),
    permittedOf(deps.directory, user.collegeId, { passDate, studentId: student.id, periods }),
  ]);
  const usedThisMonth = thisMonth.filter(wasUsed).length;
  const refused = thisMonth.filter((p) => p.passDate === passDate && (p.status === "REJECTED" || p.status === "REVOKED")).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];

  const at = now.toISOString();
  const pass: GatePass = {
    id: randomUUID(), collegeId: user.collegeId,
    studentId: student.id, studentUid: user.uid, studentName: student.name, rollNumber: student.rollNumber,
    ...(student.photoUrl ? { photoUrl: student.photoUrl } : {}),
    department: owner.department, ...(student.courseName ? { courseName: student.courseName } : {}),
    year: student.year, section: student.section,
    reason: input.reason, passDate, fromTime: periods[0].startTime, toTime: periods[periods.length - 1].endTime, periods,
    ...(input.graceMinutes ? { graceMinutes: input.graceMinutes, requestedGraceMinutes: input.graceMinutes } : {}),
    ...(permissionPeriods.length ? { permissionPeriods } : {}), ...(usedThisMonth ? { usedThisMonth } : {}),
    ...(refused ? { refusedToday: { status: refused.status as "REJECTED" | "REVOKED", ...(refused.decidedBy ? { byName: refused.decidedBy.name } : {}), ...(refused.remark ? { remark: refused.remark } : {}) } } : {}),
    status: "PENDING",
    approverUids: Array.from(new Set([inchargeUid, mentorUid].filter((u): u is string => !!u))),
    ...(inchargeUid ? { inchargeUid } : {}), ...(mentorUid ? { mentorUid } : {}),
    history: [{ action: "CREATE", at, actorUid: user.uid, actorName: user.name }],
    version: 1, createdAt: at, updatedAt: at,
  };
  const { expired } = await deps.store.create(user.collegeId, pass, now); // throws CONFLICT while another pass holds the day
  if (expired) await afterCommit(deps, SYSTEM_ACTOR, expired, "EXPIRE");

  await afterCommit(deps, user, pass, "CREATE");
  await swallow(() => deps.notifier.passRaised(pass, recipientsOf(hodUids, pass)));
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
  // The student's record, the calendar or the class timings may have changed since the request: approve what is true now.
  if (action === "APPROVE" && stored.status === "PENDING") {
    const now = await refreshPass(deps, stored, { tellApprovers: false });
    if (now.outcome === "CLOSED") throw new GatePassError("CONFLICT", `Unable to approve: ${now.reason} The request has been closed.`);
    if (now.outcome === "CHANGED_MEANWHILE") throw new GatePassError("CONFLICT", "This request has just changed. Refresh and try again.");
    if (now.outcome === "NO_STUDENT") throw new GatePassError("INVALID", "Unable to approve: the student's record was not found.");
  }

  const now = deps.clock.now();
  const at = now.toISOString();
  // A permission may have been approved (or revoked) since the pass was raised.
  const permissionPeriods = action === "APPROVE" ? await permittedOf(deps.directory, user.collegeId, stored) : undefined;
  const saved = await deps.store.update(user.collegeId, id, (current) => {
    // An overdue request can still be withdrawn, but not decided. An approved pass that is over stays as it is: ending it
    // then would only rewrite the record of a pass that was used.
    if (isExpired(current, now) && !(action === "CANCEL" && current.status === "PENDING")) {
      throw new GatePassError("EXPIRED", current.periods?.length && current.status === "PENDING" && hasStarted(current, now)
        ? "The first period has already started, so this request can no longer be decided. The student can raise a new pass."
        : current.status === "APPROVED" ? "This gate pass is already over." : "This pass has expired.");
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
        ...withPermission(action === "APPROVE" && graceMinutes !== undefined ? withGrace(current, graceMinutes) : current, permissionPeriods),
        status, ...decided, ...(remark ? { remark } : {}), updatedAt: at,
        history: [...current.history, {
          action, at, actorUid: user.uid, actorName: user.name, ...(remark ? { remark } : {}),
          ...(action === "APPROVE" && graceMinutes !== undefined && graceMinutes !== (current.graceMinutes ?? 0) ? { remark: `Grace changed from ${current.graceMinutes ?? 0} to ${graceMinutes} min` } : {}),
        }],
      },
    };
  });

  await afterCommit(deps, user, saved, action);
  if (action !== "CANCEL") await swallow(() => deps.notifier.passDecided(saved, action));
  // Closing a pass that was already over changes nothing for anyone, so nobody is told.
  else if (!isExpired(stored, now)) await swallow(async () => deps.notifier.passWithdrawn(saved, await withdrawalRecipients(deps.directory, seen, saved)));
  return saved;
}

const recipientsOf = (hodUids: readonly string[], pass: Pick<GatePass, "inchargeUid" | "mentorUid">): Recipient[] => [
  ...hodUids.map((uid): Recipient => ({ uid, capacity: "HOD" })),
  ...(pass.inchargeUid ? [{ uid: pass.inchargeUid, capacity: "CLASS_INCHARGE" as const }] : []),
  ...(pass.mentorUid ? [{ uid: pass.mentorUid, capacity: "MENTOR" as const }] : []),
];

/** Whoever approved it; or, when it was still waiting, everyone it was waiting for. Each person once, never the student. */
async function withdrawalRecipients(directory: ApproverDirectory, live: GatePass, saved: GatePass): Promise<Recipient[]> {
  if (saved.passNumber && saved.decidedBy) return [{ uid: saved.decidedBy.uid, capacity: saved.decidedBy.capacity }];
  const seen = new Set<string>([saved.studentUid]);
  return recipientsOf(await directory.hodUidsOf(saved.collegeId, saved.department, saved.year), live).filter((r) => !seen.has(r.uid) && !!seen.add(r.uid));
}

/** Closes a request nobody decided in time (the scheduled sweep). False when it was decided or withdrawn meanwhile. */
export async function expirePass(deps: GatePassDeps, pass: GatePass): Promise<boolean> {
  const now = deps.clock.now();
  try {
    const saved = await deps.store.update(pass.collegeId, pass.id, (current) => {
      const next = expireIfDue(current, now);
      if (!next) throw new GatePassError("CONFLICT", "This request has already been decided.");
      return { next };
    });
    await afterCommit(deps, SYSTEM_ACTOR, saved, "EXPIRE");
    // An old one is only being tidied up: telling the student days later would help nobody.
    if (saved.passDate === istDateKey(now)) await swallow(() => deps.notifier.passExpired(saved));
    return true;
  } catch (err) {
    if (err instanceof GatePassError) return false;
    throw err;
  }
}

export type RefreshResult =
  | { outcome: "UNCHANGED" | "UPDATED" | "CHANGED_MEANWHILE" | "NO_STUDENT" }
  | { outcome: "CLOSED"; reason: string };

/**
 * Brings an open pass of today in line with the student's record, the calendar and the class timings (upToDate.ts), and
 * saves what changed. One that can no longer stand is closed by the system with the reason - a waiting request as
 * Rejected, an approved pass not yet in use as Revoked, giving its periods back - and the student is told. Someone new on
 * a waiting request is told about it. Refuses to write over a pass that changed while this was being worked out.
 */
export async function refreshPass(deps: GatePassDeps, pass: GatePass, opts: { tellApprovers?: boolean } = {}): Promise<RefreshResult> {
  const now = deps.clock.now();
  const live = await upToDate(deps.directory, pass, now);
  if (!live.studentFound) return { outcome: "NO_STUDENT" };
  const reason = live.closeReason;
  // Overdue as well: it expires like any other undecided request.
  if (reason && isExpired(pass, now)) return { outcome: "UNCHANGED" };
  const moved = live.pass.inchargeUid !== pass.inchargeUid || live.pass.mentorUid !== pass.mentorUid;
  if (!reason && !moved && live.changes.length === 0) return { outcome: "UNCHANGED" };

  const at = now.toISOString();
  const event = { at, actorUid: SYSTEM_ACTOR.uid, actorName: SYSTEM_ACTOR.name };
  const changed = live.changes.map((remark) => ({ action: "UPDATE" as const, ...event, remark }));
  const action = pass.status === "PENDING" ? "REJECT" as const : "REVOKE" as const;
  let saved: GatePass;
  try {
    saved = await deps.store.update(pass.collegeId, pass.id, (current) => {
      if (current.version !== pass.version || current.status !== pass.status) throw new GatePassError("CONFLICT", "This request has just changed.");
      const next: GatePass = { ...live.pass, history: [...current.history, ...changed] };
      if (!reason) return { next };
      const lock = lockedPeriodsAfter(current, action, now);
      // The system closed it: the approver who had approved it (still in the history) must not read as the one who revoked it.
      delete next.decidedBy;
      delete next.decidedAt;
      return { next: { ...next, status: nextStatus(current.status, action), remark: reason, updatedAt: at, history: [...next.history, { action, ...event, remark: reason }] }, ...(lock ? { lock } : {}) };
    });
  } catch (err) {
    if (err instanceof GatePassError && err.code === "CONFLICT") return { outcome: "CHANGED_MEANWHILE" };
    throw err;
  }

  if (reason) {
    await afterCommit(deps, SYSTEM_ACTOR, saved, action);
    await swallow(() => deps.notifier.passDecided(saved, action));
    return { outcome: "CLOSED", reason };
  }
  if (changed.length) await afterCommit(deps, SYSTEM_ACTOR, saved, "UPDATE");
  if (saved.fromTime !== pass.fromTime || saved.toTime !== pass.toTime) await swallow(() => deps.notifier.passRetimed(saved));
  if (saved.status === "PENDING" && opts.tellApprovers !== false) {
    await swallow(async () => {
      const newDepartment = saved.department !== pass.department || saved.year !== pass.year;
      const hods = newDepartment ? await deps.directory.hodUidsOf(saved.collegeId, saved.department, saved.year) : [];
      const added = recipientsOf(hods, saved).filter((r) => r.uid !== saved.studentUid && !pass.approverUids.includes(r.uid));
      if (added.length) await deps.notifier.passRaised(saved, added);
    });
  }
  return { outcome: "UPDATED" };
}

/** Replaces the pass's permission-covered periods with `periods` (undefined = leave as it is). */
function withPermission(pass: GatePass, periods: number[] | undefined): GatePass {
  if (!periods) return pass;
  const next = { ...pass };
  if (periods.length) next.permissionPeriods = periods; else delete next.permissionPeriods;
  return next;
}

function withGrace(pass: GatePass, minutes: number): GatePass {
  const next = { ...pass };
  if (minutes > 0) next.graceMinutes = minutes; else delete next.graceMinutes;
  return next;
}

function afterCommit(deps: GatePassDeps, user: Pick<ActingUser, "uid" | "name">, pass: GatePass, action: keyof typeof AUDIT) {
  // The audit trail never holds the free-text reason - only who, when and which window.
  return swallow(() => deps.audit.record(pass.collegeId, {
    action: AUDIT[action], performedBy: user.uid, performedByName: user.name, targetId: pass.id,
    details: { studentId: pass.studentId, passDate: pass.passDate, fromTime: pass.fromTime, toTime: pass.toTime, ...(pass.periods?.length ? { periods: pass.periods.map((p) => p.period) } : {}) },
  }));
}

/** Audit and notification are best effort: a failure there never undoes a decision that is already saved. */
async function swallow(run: () => Promise<void>) {
  try { await run(); } catch (err) { console.error("[gate-passes] after-commit step failed", err); }
}
