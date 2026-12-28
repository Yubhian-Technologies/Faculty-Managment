import type { Firestore } from "firebase-admin/firestore";
import { currentStage } from "@/lib/approvals";
import type { ApprovalRequest, EngineEvent, EventSink, StageId } from "@/lib/approvals";
import { approversOf as eventApproversOf } from "@/lib/eventRequests/notifications";
import type { EventRequestPayload } from "@/lib/eventRequests/types";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { principalSeesOnly } from "./rules";
import { CELL_STAGE_LABELS, type Cell, type CellEventPayload, type CellFormationPayload, type CellStage } from "./types";

// Turns engine events into in-app notifications. Best-effort by contract (the engine swallows anything thrown here).

export const CELL_STAGE_LINK: Record<CellStage, string> = { HEAD: "/panel/cells", HOD: "/hod/cells", PRINCIPAL: "/principal/cells" };
export const FACULTY_LINK = "/panel/cells";

/** Login uids of whoever can act at `stage`. HOD and Principal are found as for event requests (only the request's department is read). */
export async function approversOf(db: Firestore, collegeId: string, stage: StageId, req: ApprovalRequest<CellFormationPayload | CellEventPayload>): Promise<string[]> {
  if (stage === "HEAD") {
    const cellId = (req.payload as CellEventPayload).cellId;
    const cell = (await db.collection("colleges").doc(collegeId).collection("cells").doc(cellId).get()).data() as Cell | undefined;
    return cell ? [cell.headUid] : [];
  }
  return eventApproversOf(db, collegeId, stage, req as unknown as ApprovalRequest<EventRequestPayload>);
}

const when = (p: CellEventPayload) => `${dmy(p.startAt.slice(0, 10))} ${p.startAt.slice(11)}`;
const summary = (p: CellEventPayload) => `${p.title} (${p.cellName}, ${when(p)}, ${p.venue})`;

export function createCellFormationSink(db: Firestore): EventSink<CellFormationPayload> {
  return async (collegeId: string, event: EngineEvent, req: ApprovalRequest<CellFormationPayload>) => {
    const p = req.payload;
    const last = req.history[req.history.length - 1];
    if (event === "SUBMITTED" || event === "ADVANCED" || event === "ESCALATED") {
      const stage = currentStage(req) as CellStage | null;
      if (!stage) return;
      for (const uid of await approversOf(db, collegeId, stage, req)) {
        if (uid === req.requesterUid) continue;
        await notify(db, collegeId, uid, "CELL_FORMATION_PENDING", "Forum formation awaiting your decision",
          `${req.requesterName} (${p.department}) asks to form ${p.name} (${p.shortName}) - awaiting ${CELL_STAGE_LABELS[stage]}.`, CELL_STAGE_LINK[stage]);
      }
      return;
    }
    if (event === "APPROVED") await notify(db, collegeId, req.requesterUid, "CELL_FORMATION_APPROVED", "Forum approved", `${p.name} is formed under the Statutory Body. You are its Faculty Head.`, FACULTY_LINK);
    if (event === "REJECTED") await notify(db, collegeId, req.requesterUid, "CELL_FORMATION_REJECTED", "Forum formation rejected", `${p.name} was rejected by ${last?.actorName ?? "an approver"}${last?.remark ? `: ${last.remark}` : ""}.`, FACULTY_LINK);
  };
}

export function createCellEventSink(db: Firestore): EventSink<CellEventPayload> {
  /** The Principal only watches a department event: told when it is raised and when it is approved. */
  const tellPrincipal = async (collegeId: string, req: ApprovalRequest<CellEventPayload>, what: string) => {
    if (!principalSeesOnly(req.payload.audience)) return;
    for (const doc of await findUsersByRoles(db, collegeId, ["PRINCIPAL", "VICE_PRINCIPAL"])) {
      await notify(db, collegeId, doc.id, "CELL_EVENT_FYI", "Forum event (for your information)", `${summary(req.payload)} ${what}. No decision is needed from you.`, CELL_STAGE_LINK.PRINCIPAL);
    }
  };

  return async (collegeId: string, event: EngineEvent, req: ApprovalRequest<CellEventPayload>) => {
    const p = req.payload;
    const last = req.history[req.history.length - 1];
    if (event === "SUBMITTED" || event === "ADVANCED" || event === "ESCALATED") {
      const stage = currentStage(req) as CellStage | null;
      if (!stage) return;
      for (const uid of await approversOf(db, collegeId, stage, req)) {
        if (uid === req.requesterUid) continue;
        await notify(db, collegeId, uid, "CELL_EVENT_PENDING", "Forum event awaiting your decision", `${req.requesterName}: ${summary(p)} - awaiting ${CELL_STAGE_LABELS[stage]}.`, CELL_STAGE_LINK[stage]);
      }
      if (event === "SUBMITTED") await tellPrincipal(collegeId, req, "was raised");
      return;
    }
    if (event === "APPROVED") {
      await notify(db, collegeId, req.requesterUid, "CELL_EVENT_APPROVED", "Forum event approved", `${summary(p)} is approved. You can now set up its registration.`, FACULTY_LINK);
      await tellPrincipal(collegeId, req, "was approved");
    } else if (event === "REJECTED") {
      await notify(db, collegeId, req.requesterUid, "CELL_EVENT_REJECTED", "Forum event rejected", `${summary(p)} was rejected by ${last?.actorName ?? "an approver"}${last?.remark ? `: ${last.remark}` : ""}.`, FACULTY_LINK);
    }
  };
}
