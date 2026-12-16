import type { Firestore } from "firebase-admin/firestore";
import { currentStage } from "@/lib/approvals";
import type { ApprovalRequest, EngineEvent, EventSink, StageId } from "@/lib/approvals";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { EVENT_REQUEST_STAGE_LABELS, type EventRequestPayload, type EventRequestStage } from "./types";

// Turns engine events into in-app notifications. Best-effort by contract (the engine swallows anything thrown here),
// so a failing notification can never block or undo a decision.

export const STAGE_LINK: Record<EventRequestStage, string> = {
  HOD: "/hod/event-requests",
  PRINCIPAL: "/principal/event-requests",
  MANAGEMENT: "/management/event-requests",
  ACCOUNTS: "/accounts/event-requests",
  COLLEGE_OFFICE: "/accounts/event-requests", // an older request's last stage; Accounts decides it
};

export const FACULTY_LINK = "/panel/event-requests";

/** Login uids of whoever can act at `stage` for this request. */
export async function approversOf(db: Firestore, collegeId: string, stage: StageId, req: ApprovalRequest<EventRequestPayload>): Promise<string[]> {
  if (stage === "HOD") {
    const uids = new Set<string>();
    const dept = await db.collection("colleges").doc(collegeId).collection("departments").where("name", "==", req.scope).limit(1).get();
    const hodUid = (dept.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
    if (hodUid) uids.add(hodUid);
    // Department Office heads and seat-holders aren't always recorded as hodUid.
    for (const doc of await findUsersByRoles(db, collegeId, ["HOD", "DEPARTMENT_OFFICE"])) {
      const u = doc.data() as { department?: string; departments?: string[] };
      if (u.department === req.scope || u.departments?.includes(req.scope)) uids.add(doc.id);
    }
    return Array.from(uids);
  }
  if (stage === "PRINCIPAL") return (await findUsersByRoles(db, collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR"])).map((d) => d.id);
  // Management is a global role: its profiles sit in systemUsers, not under a college.
  if (stage === "MANAGEMENT") return (await db.collection("systemUsers").where("role", "==", "MANAGEMENT").get()).docs.map((d) => d.id);
  if (stage === "ACCOUNTS" || stage === "COLLEGE_OFFICE") {
    // Accounts is a location login: its profiles sit under the college's location, not under the college (same as payroll's notifyPayroll).
    const locationId = ((await db.collection("colleges").doc(collegeId).get()).data() as { locationId?: string } | undefined)?.locationId;
    if (!locationId) return [];
    const snap = await db.collection("locations").doc(locationId).collection("locationUsers").where("role", "==", "ACCOUNTS").get();
    return snap.docs.map((d) => d.id);
  }
  return [];
}

export const eventSummary = (p: EventRequestPayload) =>
  `${p.title} (${p.startDate === p.endDate ? dmy(p.startDate) : `${dmy(p.startDate)} to ${dmy(p.endDate)}`}, ${p.venue})`;

export function createEventRequestSink(db: Firestore): EventSink<EventRequestPayload> {
  return async (collegeId: string, event: EngineEvent, req: ApprovalRequest<EventRequestPayload>) => {
    const p = req.payload;
    const last = req.history[req.history.length - 1];

    if (event === "SUBMITTED" || event === "ADVANCED" || event === "ESCALATED") {
      const stage = currentStage(req) as EventRequestStage | null;
      if (!stage) return;
      for (const uid of await approversOf(db, collegeId, stage, req)) {
        if (uid === req.requesterUid) continue;
        await notify(db, collegeId, uid, "EXTERNAL_EVENT_PENDING", "Event request awaiting your decision",
          `${req.requesterName} (${p.department}): ${eventSummary(p)} - awaiting ${EVENT_REQUEST_STAGE_LABELS[stage] ?? stage}.`, STAGE_LINK[stage]);
      }
      return;
    }

    const outcome: Record<string, { type: string; title: string; verb: string }> = {
      APPROVED: { type: "EXTERNAL_EVENT_APPROVED", title: "Event request approved", verb: "approved by all three levels. Add your work adjustment plan for the classes you will miss" },
      REJECTED: { type: "EXTERNAL_EVENT_REJECTED", title: "Event request rejected", verb: `rejected by ${last?.actorName ?? "an approver"}${last?.remark ? `: ${last.remark}` : ""}` },
      CANCELLED: { type: "EXTERNAL_EVENT_CANCELLED", title: "Event request withdrawn", verb: "withdrawn" },
    };
    const o = outcome[event];
    if (!o) return;
    await notify(db, collegeId, req.requesterUid, o.type, o.title, `${eventSummary(p)} was ${o.verb}.`, FACULTY_LINK);
  };
}
