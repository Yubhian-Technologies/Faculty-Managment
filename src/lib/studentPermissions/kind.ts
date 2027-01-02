import type { Transaction } from "firebase-admin/firestore";
import { stageOptions, type ApprovalKind } from "@/lib/approvals";
import { headsRequest } from "./directory";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import {
  addOnDutyInTx, applyOnDutyToExistingSessions, presentSourceId, releaseOnDutyFromSessions, removeOnDutyInTx,
} from "@/lib/studentAttendance/onDuty";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { appendPermissionAuditInTx } from "./audit";
import { canDecideStage } from "./decisionRules";
import { loadStudentsByIds } from "@/lib/students/loadStudents";
import { periodsOn, proofDueDateOf } from "./rules";
import { nowMinutesIST, periodStartsOf, startedPeriods } from "./revokeCutoff";
import { oversees } from "./roles";
import { DEFAULT_PROOF_DUE, PERMISSION_KIND, type PermissionContext, type PermissionPayload } from "./types";

// The student-permission kind for the approvals engine: its stages, who may
// decide them, and what approval DOES. The only thing approval does is tell the
// attendance module (through its neutral on-duty API) that these students are
// away for these periods - nothing here knows how attendance marks are stored.

export const sourceOf = (id: string) => `permission:${id}`;

/** The covered days grouped by the periods they carry, so each group is written / applied once. */
export function datesByPeriods(payload: PermissionPayload): [PermissionPayload["periods"], string[]][] {
  const groups = new Map<string, [PermissionPayload["periods"], string[]]>();
  for (const d of payload.coverageDates) {
    const p = payload.periodsByDate?.[d] ?? payload.periods;
    const g = groups.get(JSON.stringify(p)) ?? [p, []];
    g[1].push(d);
    groups.set(JSON.stringify(p), g);
  }
  return Array.from(groups.values());
}

/** Students grouped by (section, year), the unit the attendance sessions are found by. */
export function sessionTargets(payload: PermissionPayload) {
  return groupBySection(payload.students);
}

function groupBySection(students: readonly { id: string; section?: string; year: number }[]) {
  const groups = new Map<string, { section: string; year: number; studentIds: string[] }>();
  for (const s of students) {
    if (!s.section) continue;
    const key = `${s.section}|${s.year}`;
    const g = groups.get(key) ?? { section: s.section, year: s.year, studentIds: [] };
    if (!g.studentIds.includes(s.id)) g.studentIds.push(s.id);
    groups.set(key, g);
  }
  return Array.from(groups.values());
}

/**
 * Where a request's attendance sessions can be: the section each student was in when it was raised, and the one they are in
 * now. Someone who changed section after approval has sessions in both, and both must be updated or released.
 */
export async function liveSessionTargets(db: FirebaseFirestore.Firestore, collegeId: string, payload: PermissionPayload) {
  const now = await loadStudentsByIds(db, collegeId, payload.students.map((s) => s.id));
  return groupBySection([...payload.students, ...now]);
}

export const studentPermissionKind: ApprovalKind<PermissionPayload, PermissionContext, Transaction> = {
  kind: PERMISSION_KIND,

  stageScope: (stage, req) => (stage === "HOD" ? req.scope : stage === "CLASS_INCHARGE" ? req.payload.inchargeUid ?? "none" : stage === "MENTOR" ? req.payload.mentorUid ?? "none" : stage === "DELEGATED_FACULTY" ? req.payload.delegatedFacultyUid ?? req.scope : "*"),

  async canDecide(ctx, req, stage, actor) {
    // Sent back for correction: nobody decides it until the requester has corrected and resubmitted it.
    if (req.payload.correction?.status === "OPEN") return false;
    const options = stageOptions(stage);
    let headsRequestDepartment = false;
    if ((options.includes("HOD") || options.includes("DELEGATED_FACULTY")) && ctx.actorRoles.includes("HOD")) {
      headsRequestDepartment = await headsRequest(ctx.db, ctx.collegeId, actor.uid, ctx.actorRoles, req);
    }
    let isRecordedIncharge = false;
    if (options.includes("CLASS_INCHARGE") && req.payload.inchargeUid) {
      isRecordedIncharge = (await getFacultyIdCandidates(ctx.db, ctx.collegeId, actor.uid)).includes(req.payload.inchargeUid);
    }
    let isDelegatedFaculty = false;
    if (options.includes("DELEGATED_FACULTY") && req.payload.delegatedFacultyUid) {
      isDelegatedFaculty = (await getFacultyIdCandidates(ctx.db, ctx.collegeId, actor.uid)).includes(req.payload.delegatedFacultyUid) || actor.uid === req.payload.delegatedFacultyUid;
    }
    return canDecideStage({
      stage, actorUid: actor.uid, requesterUid: req.requesterUid, actorRoles: ctx.actorRoles,
      isRecordedMentor: options.includes("MENTOR") && req.payload.mentorUid === actor.uid,
      headsRequestDepartment, isRecordedIncharge, isDelegatedFaculty,
    });
  },

  // A stuck request can be withdrawn on the student's behalf by the department's HOD or the Principal / Vice Principal.
  async canCancel(ctx, req, actor) {
    if (actor.uid === req.requesterUid) return false;
    if (oversees(ctx.actorRoles)) return true;
    return headsRequest(ctx.db, ctx.collegeId, actor.uid, ctx.actorRoles, req);
  },

  // The department's HOD (and the Principal / Vice Principal) may revoke whatever stage approved it - never the requester.
  async canRevoke(ctx, req, actor) {
    if (actor.uid === req.requesterUid) return false;
    if (oversees(ctx.actorRoles)) return true;
    return headsRequest(ctx.db, ctx.collegeId, actor.uid, ctx.actorRoles, req);
  },

  // A revoke ends the permission from now on. A permission that is already over has nothing left to end, so it can only be
  // revoked to REMOVE the attendance it covered - the HOD's explicit choice, recorded with who made it.
  revokeReasonOptional: true,
  revokeBlockedReason: (ctx, req) =>
    req.payload.toDate < istDateKey() && ctx.revokePast !== "REMOVE"
      ? "This permission has already ended. To undo it, revoke it and choose to remove the attendance already recorded; otherwise ask the College Office to correct individual marks."
      : null,

  // The first approval closes the request: whoever decides the stage it is waiting at finishes it (no later stage is asked).
  completesAllOnApprove: () => true,

  // A class with no incharge or delegated faculty assigned would strand the request at that stage.
  isStageActionable: async (_ctx, req, stage) => stageOptions(stage).some((s) => (s === "CLASS_INCHARGE" ? !!req.payload.inchargeUid : s === "MENTOR" ? !!req.payload.mentorUid : s === "DELEGATED_FACULTY" ? !!req.payload.delegatedFacultyUid : true)),

  // Committed atomically with the decision: the day documents attendance reads. If
  // this succeeds, any period opened from now on is pre-marked, even if the heavier
  // retro-apply below hits trouble.
  async applyInTransaction(tx, ctx, req, change) {
    const cover = {
      sourceId: sourceOf(req.id), dates: req.payload.coverageDates, studentIds: req.payload.students.map((s) => s.id),
    };
    if (change === "APPROVED") {
      if (typeof ctx.proofLaterOverride === "boolean" && req.payload.eventLocation !== "INTERNAL") {
        req.payload = { ...req.payload, proofLater: ctx.proofLaterOverride };
      }
      if (req.payload.proofLater) {
        // The deadline starts here: the rule that applied when it was raised (7 days if it predates the setting), counted from the last covered day.
        const dueDate = proofDueDateOf(req.payload.coverageDates, (req.payload.proofDue ?? DEFAULT_PROOF_DUE).days);
        req.payload = { ...req.payload, proofOpen: true, afterProof: { status: "PENDING", files: [], ...(dueDate ? { dueDate } : {}) } };
      }
      // Both normal approvals and proof-later approvals start in ON_DUTY (Permission) mid-state.
      for (const [periods, dates] of datesByPeriods(req.payload)) addOnDutyInTx(tx, ctx.db, ctx.collegeId, { ...cover, dates, periods });
      return;
    }
    if (req.payload.proofLater && req.payload.afterProof?.status === "REJECTED") {
      // Attendance was already released with the rejection, so there is nothing to undo - but who revoked is still logged.
      if (ctx.revokeActor) {
        appendPermissionAuditInTx(tx, ctx.db, ctx.collegeId, {
          requestId: req.id, action: "REVOKED", actorUid: ctx.revokeActor.uid, actorName: ctx.revokeActor.name, actorRoles: [...ctx.actorRoles],
          remark: req.history[req.history.length - 1]?.remark,
          meta: { proofRejected: true, coverageDates: req.payload.coverageDates },
        });
      }
      return;
    }
    // REVOKED: the permission ends from this moment. Earlier days are left alone; later days are removed; today keeps only
    // the periods that have already started (attendance may be under way or marked for them).
    const sid = req.payload.afterProof?.status === "VERIFIED" ? presentSourceId(sourceOf(req.id)) : sourceOf(req.id);
    const now = new Date();
    const today = istDateKey(now);
    const at = nowMinutesIST(now);
    const students = req.payload.students;
    const choice = ctx.revokePast ?? "KEEP";
    const by = ctx.revokeActor;
    const revokedFrom = { date: today, time: istTimeHHMM(now), pastAttendance: choice, ...(by ? { byUid: by.uid, byName: by.name } : {}), at: now.toISOString() };
    if (by) {
      // The choice is on the request AND in the immutable trail, committed with the revoke itself.
      appendPermissionAuditInTx(tx, ctx.db, ctx.collegeId, {
        requestId: req.id, action: "REVOKED", actorUid: by.uid, actorName: by.name, actorRoles: [...ctx.actorRoles],
        remark: req.history[req.history.length - 1]?.remark,
        changes: { pastAttendance: { from: null, to: choice } },
        meta: { revokedFrom: today, atTime: revokedFrom.time, pastAttendance: choice, coverageDates: req.payload.coverageDates },
      });
    }
    if (choice === "REMOVE") {
      // Option A: the permission never counted - every covered day is given back, past days and started periods included.
      removeOnDutyInTx(tx, ctx.db, ctx.collegeId, { ...cover, sourceId: sid, dates: cover.dates });
      req.payload = { ...req.payload, revokedFrom, proofOpen: false };
      return;
    }
    // Option B (the default): the days already lived keep their On Duty.
    removeOnDutyInTx(tx, ctx.db, ctx.collegeId, { ...cover, sourceId: sid, dates: cover.dates.filter((d) => d > today) });
    if (cover.dates.includes(today)) {
      const covered = periodsOn(req.payload, today);
      const classes = new Map<string, { courseId?: string; year: number; ids: string[] }>();
      for (const s of students) {
        const g = classes.get(`${s.courseId ?? ""}|${s.year}`) ?? { courseId: s.courseId, year: s.year, ids: [] };
        g.ids.push(s.id);
        classes.set(`${s.courseId ?? ""}|${s.year}`, g);
      }
      for (const g of classes.values()) {
        const timings = await periodStartsOf(ctx.db, ctx.collegeId, g.courseId, g.year);
        // A class whose timing can't be read keeps today as it is: never undo attendance we can't place in time.
        const keep = timings ? startedPeriods(covered, timings, at) : covered;
        if (Array.isArray(keep) && keep.length === 0) removeOnDutyInTx(tx, ctx.db, ctx.collegeId, { sourceId: sid, dates: [today], studentIds: g.ids });
        else addOnDutyInTx(tx, ctx.db, ctx.collegeId, { sourceId: sid, dates: [today], studentIds: g.ids, periods: keep });
      }
    }
    req.payload = { ...req.payload, revokedFrom, proofOpen: false };
  },

  // Sessions that already exist (created, or even submitted, before approval).
  async afterApproved(ctx, req) {
    // A rejected proof stays APPROVED, and what its after-step has to do is RELEASE the sessions (the on-duty cover was already
    // removed with the decision). Applying would find no cover, change nothing and let the failed release be marked done, so
    // a retry finishes the release instead. Same call as reviewProof's REJECT.
    if (req.payload.proofLater && req.payload.afterProof?.status === "REJECTED") {
      await releaseOnDutyFromSessions(ctx.db, ctx.collegeId, { dates: req.payload.coverageDates, students: await liveSessionTargets(ctx.db, ctx.collegeId, req.payload) });
      return;
    }
    for (const [periods, dates] of datesByPeriods(req.payload)) await applyOnDutyToExistingSessions(ctx.db, ctx.collegeId, { dates, periods, students: await liveSessionTargets(ctx.db, ctx.collegeId, req.payload) });
  },
  // An approved request withdrawn while its proof was open never counted: every covered day is given back.
  async afterCancelled(ctx, req) {
    await releaseOnDutyFromSessions(ctx.db, ctx.collegeId, { dates: req.payload.coverageDates, students: await liveSessionTargets(ctx.db, ctx.collegeId, req.payload) });
  },
  async afterRevoked(ctx, req) {
    if (req.payload.proofLater && req.payload.afterProof?.status === "REJECTED") return;
    // From the revoke day on; what is still covered (today's started periods) is kept by the release itself.
    // With "remove past attendance" every covered day is released; otherwise only from the revoke day on.
    const from = req.payload.revokedFrom?.pastAttendance === "REMOVE" ? "" : req.payload.revokedFrom?.date ?? istDateKey();
    await releaseOnDutyFromSessions(ctx.db, ctx.collegeId, { dates: req.payload.coverageDates.filter((d) => d >= from), students: await liveSessionTargets(ctx.db, ctx.collegeId, req.payload) });
  },
};
