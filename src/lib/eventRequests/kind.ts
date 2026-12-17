import type { Transaction } from "firebase-admin/firestore";
import type { ApprovalKind } from "@/lib/approvals";
import { canHodManageFacultyDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { canDecideStage, hasApproved } from "./rules";
import { EVENT_REQUEST_KIND, type EventRequestContext, type EventRequestPayload } from "./types";

// The event request kind for the approvals engine: its stages and who may decide each. Approval changes nothing
// elsewhere (no attendance or timetable effect), so there are no side-effect hooks. Every stage must approve in order
// (no completesAllOnApprove), and nobody decides their own request.

export const eventRequestKind: ApprovalKind<EventRequestPayload, EventRequestContext, Transaction> = {
  kind: EVENT_REQUEST_KIND,

  stageScope: (stage, req) => (stage === "HOD" ? req.scope : "*"),

  async canDecide(ctx, req, stage, actor) {
    let headsRequestDepartment = false;
    if (stage === "HOD" && ctx.actorRoles.includes("HOD")) {
      // activeOnly:false - an authorisation question about a SPECIFIC department, not "which one am I working in now".
      const scope = await getHodDepartmentScope(ctx.db, ctx.collegeId, actor.uid, { activeOnly: false });
      headsRequestDepartment = canHodManageFacultyDepartment(scope, req.scope);
    }
    return canDecideStage({ stage, actorUid: actor.uid, requesterUid: req.requesterUid, actorRoles: ctx.actorRoles, headsRequestDepartment, alreadyApproved: hasApproved(req, actor.uid) });
  },
};
