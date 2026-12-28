import type { Transaction } from "firebase-admin/firestore";
import type { ApprovalKind } from "@/lib/approvals";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { canHodManageFacultyDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { canDecideStage } from "./rules";
import { CELL_EVENT_KIND, CELL_FORMATION_KIND, type Cell, type CellContext, type CellEventPayload, type CellFormationPayload } from "./types";

// The two kinds the cell module adds to the approvals engine: forming a cell (HOD, then Principal) and a cell's event
// (department: Faculty Head, then HOD; whole college: Principal). Nobody decides their own request.

async function hodHeadsDepartment(ctx: CellContext, uid: string, roles: readonly string[], department: string) {
  if (!ctx.actorRoles.includes("HOD") || !roles.includes("HOD")) return false;
  // activeOnly:false - an authorisation question about a SPECIFIC department, not "which one am I working in now".
  const scope = await getHodDepartmentScope(ctx.db, ctx.collegeId, uid, { activeOnly: false });
  return canHodManageFacultyDepartment(scope, department);
}

export const cellsCollection = (db: CellContext["db"], collegeId: string) => db.collection("colleges").doc(collegeId).collection("cells");

export const cellFormationKind: ApprovalKind<CellFormationPayload, CellContext, Transaction> = {
  kind: CELL_FORMATION_KIND,

  stageScope: (stage, req) => (stage === "HOD" ? req.scope : "*"),

  async canDecide(ctx, req, stage, actor) {
    return canDecideStage({
      stage, actorUid: actor.uid, requesterUid: req.requesterUid, actorRoles: ctx.actorRoles, isCellHead: false, alreadyApproved: false,
      headsRequestDepartment: stage === "HOD" ? await hodHeadsDepartment(ctx, actor.uid, ctx.actorRoles, req.scope) : false,
    });
  },

  /** The cell is created under the Statutory Body with the requester as its Faculty Head. Its id is the request's, so a retry changes nothing. */
  async afterApproved(ctx, req) {
    const ref = cellsCollection(ctx.db, ctx.collegeId).doc(req.id);
    if ((await ref.get()).exists) return;
    const faculty = await ctx.db.collection("colleges").doc(ctx.collegeId).collection("facultyMembers").where("userUid", "==", req.requesterUid).limit(1).get();
    const cell: Cell = {
      id: req.id, name: req.payload.name, shortName: req.payload.shortName, description: req.payload.purpose,
      headUid: req.requesterUid, headFacultyId: faculty.docs[0]?.id ?? "", headName: req.payload.facultyName, headDepartment: req.payload.department,
      status: "ACTIVE", createdFromRequestId: req.id, createdAt: new Date().toISOString(),
    };
    await ref.set(cell);
    await writeAuditLogSafe(ctx.db, ctx.collegeId, { action: "CELL_CREATED", performedBy: "system", performedByName: "System", targetId: req.id, details: { name: cell.name, head: cell.headName } });
  },
};

export const cellEventKind: ApprovalKind<CellEventPayload, CellContext, Transaction> = {
  kind: CELL_EVENT_KIND,

  stageScope: (stage, req) => (stage === "HEAD" ? req.payload.cellId : stage === "HOD" ? req.scope : "*"),

  async canDecide(ctx, req, stage, actor) {
    let isCellHead = false;
    if (stage === "HEAD") {
      const cell = (await cellsCollection(ctx.db, ctx.collegeId).doc(req.payload.cellId).get()).data() as Cell | undefined;
      isCellHead = !!cell && cell.status === "ACTIVE" && cell.headUid === actor.uid;
    }
    return canDecideStage({
      stage, actorUid: actor.uid, requesterUid: req.requesterUid, actorRoles: ctx.actorRoles, isCellHead, alreadyApproved: false,
      headsRequestDepartment: stage === "HOD" ? await hodHeadsDepartment(ctx, actor.uid, ctx.actorRoles, req.scope) : false,
    });
  },
};
