import type { Transaction } from "firebase-admin/firestore";
import type { ApprovalKind } from "@/lib/approvals";
import { canHodEditDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import {
  addOnDutyInTx, applyOnDutyToExistingSessions, releaseOnDutyFromSessions, removeOnDutyInTx,
} from "@/lib/studentAttendance/onDuty";
import { istDateKey } from "@/lib/attendance/istTime";
import { canDecideStage } from "./decisionRules";
import { oversees } from "./roles";
import { PERMISSION_KIND, type PermissionContext, type PermissionPayload } from "./types";

// The student-permission kind for the approvals engine: its stages, who may
// decide them, and what approval DOES. The only thing approval does is tell the
// attendance module (through its neutral on-duty API) that these students are
// away for these periods - nothing here knows how attendance marks are stored.

const sourceOf = (id: string) => `permission:${id}`;

/** The covered days grouped by the periods they carry, so each group is written / applied once. */
function datesByPeriods(payload: PermissionPayload): [PermissionPayload["periods"], string[]][] {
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
function sessionTargets(payload: PermissionPayload) {
  const groups = new Map<string, { section: string; year: number; studentIds: string[] }>();
  for (const s of payload.students) {
    const key = `${s.section}|${s.year}`;
    const g = groups.get(key) ?? { section: s.section, year: s.year, studentIds: [] };
    g.studentIds.push(s.id);
    groups.set(key, g);
  }
  return Array.from(groups.values());
}

export const studentPermissionKind: ApprovalKind<PermissionPayload, PermissionContext, Transaction> = {
  kind: PERMISSION_KIND,

  stageScope: (stage, req) => (stage === "HOD" ? req.scope : stage === "CLASS_INCHARGE" ? req.payload.inchargeUid ?? "none" : stage === "DELEGATED_FACULTY" ? req.payload.delegatedFacultyUid ?? req.scope : "*"),

  async canDecide(ctx, req, stage, actor) {
    let headsRequestDepartment = false;
    if ((stage === "HOD" || stage === "DELEGATED_FACULTY") && ctx.actorRoles.includes("HOD")) {
      // activeOnly:false - this is an authorisation question about a SPECIFIC
      // department, not "which department am I working in right now".
      const scope = await getHodDepartmentScope(ctx.db, ctx.collegeId, actor.uid, { activeOnly: false });
      headsRequestDepartment = canHodEditDepartment(scope, req.scope);
    }
    let isRecordedIncharge = false;
    if (stage === "CLASS_INCHARGE" && req.payload.inchargeUid) {
      isRecordedIncharge = (await getFacultyIdCandidates(ctx.db, ctx.collegeId, actor.uid)).includes(req.payload.inchargeUid);
    }
    let isDelegatedFaculty = false;
    if (stage === "DELEGATED_FACULTY" && req.payload.delegatedFacultyUid) {
      isDelegatedFaculty = (await getFacultyIdCandidates(ctx.db, ctx.collegeId, actor.uid)).includes(req.payload.delegatedFacultyUid) || actor.uid === req.payload.delegatedFacultyUid;
    }
    return canDecideStage({
      stage, actorUid: actor.uid, requesterUid: req.requesterUid, actorRoles: ctx.actorRoles,
      headsRequestDepartment, isRecordedIncharge, isDelegatedFaculty,
    });
  },

  // A stuck request can be withdrawn on the student's behalf by the department's HOD or the Principal / Vice Principal.
  async canCancel(ctx, req, actor) {
    if (actor.uid === req.requesterUid) return false;
    if (oversees(ctx.actorRoles)) return true;
    if (!ctx.actorRoles.includes("HOD")) return false;
    return canHodEditDepartment(await getHodDepartmentScope(ctx.db, ctx.collegeId, actor.uid, { activeOnly: false }), req.scope);
  },

  // Once the first covered day has passed, attendance has really been taken under this approval: undoing it would rewrite
  // history (entries would flip to Absent), so it can no longer be revoked. Before that it can, freely.
  revokeBlockedReason: (_ctx, req) =>
    req.payload.fromDate < istDateKey()
      ? "This permission has already started, so its attendance has been recorded and it can no longer be revoked. Ask the College Office to correct any individual mark."
      : null,

  // The first approval closes the request: whoever decides the stage it is waiting at finishes it (no later stage is asked).
  completesAllOnApprove: () => true,

  // A class with no incharge or delegated faculty assigned would strand the request at that stage.
  isStageActionable: async (_ctx, req, stage) => (stage === "CLASS_INCHARGE" ? !!req.payload.inchargeUid : stage === "DELEGATED_FACULTY" ? !!req.payload.delegatedFacultyUid : true),

  // Committed atomically with the decision: the day documents attendance reads. If
  // this succeeds, any period opened from now on is pre-marked, even if the heavier
  // retro-apply below hits trouble.
  applyInTransaction(tx, ctx, req, change) {
    const cover = {
      sourceId: sourceOf(req.id), dates: req.payload.coverageDates, studentIds: req.payload.students.map((s) => s.id),
    };
    if (change === "APPROVED") for (const [periods, dates] of datesByPeriods(req.payload)) addOnDutyInTx(tx, ctx.db, ctx.collegeId, { ...cover, dates, periods });
    else removeOnDutyInTx(tx, ctx.db, ctx.collegeId, cover);
  },

  // Sessions that already exist (created, or even submitted, before approval).
  async afterApproved(ctx, req) {
    for (const [periods, dates] of datesByPeriods(req.payload)) await applyOnDutyToExistingSessions(ctx.db, ctx.collegeId, { dates, periods, students: sessionTargets(req.payload) });
  },
  async afterRevoked(ctx, req) {
    await releaseOnDutyFromSessions(ctx.db, ctx.collegeId, { dates: req.payload.coverageDates, students: sessionTargets(req.payload) });
  },
};
