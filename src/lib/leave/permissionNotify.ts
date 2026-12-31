import type { Firestore } from "firebase-admin/firestore";
import { parentHeadUids } from "@/lib/departments/hodTree";
import { notify, notifyRole } from "@/lib/notify";
import { waitingStages } from "@/lib/leave/approvalRouting";
import type { PermissionRequestStatus } from "@/types/permission";
import { dmy } from "@/lib/utils";

/** Only the fields these notifiers read. Deliberately not PermissionRequest:
 *  that carries Firestore Timestamps, while a just-written server object
 *  still holds plain Dates - and none of this needs either. */
interface NotifiablePermission {
  id: string;
  uid: string;
  employeeName: string;
  department?: string;
  date: string;
  fromTime: string;
  toTime: string;
  reason: string;
  status: PermissionRequestStatus;
  approverStages?: import("@/types/leave").LeaveApproverStage[];
  decisionNote?: string;
  unitRoute?: import("@/types/functionalUnit").UnitRoute;
}

// Server-only. Kept out of types/permission.ts so that file stays importable
// from client components (the same split odProof / odProofNotify use).

function describe(r: NotifiablePermission): string {
  return `${dmy(r.date)}, ${r.fromTime}-${r.toTime}`;
}

/** Tells whoever the request was routed to that it is waiting on them. */
export async function notifyPermissionRequested(
  db: Firestore,
  collegeId: string,
  request: NotifiablePermission
): Promise<void> {
  const title = "Permission Request";
  const message = `${request.employeeName} has requested permission for ${describe(request)} - ${request.reason}`;

  // Several approvers can be waiting on it; each is told.
  const stages = waitingStages(request);
  let hodUnreached = false;

  if (stages.includes("HOD") && request.unitRoute?.office === "COLLEGE_OFFICE") {
    await notifyRole(db, collegeId, "COLLEGE_OFFICE", "PERMISSION_REQUESTED", title, message, "/unit-approvals");
  } else if (stages.includes("HOD") && request.unitRoute?.office) {
    await notify(db, collegeId, request.unitRoute.headUid, "PERMISSION_REQUESTED", title, message, "/unit-approvals");
  } else if (stages.includes("HOD") && request.unitRoute) {
    // A Functional Unit member: their unit head decides (in the head's own college).
    await notify(db, request.unitRoute.headCollegeId, request.unitRoute.headUid, "PERMISSION_REQUESTED", title, message, "/functional-units/permissions");
  } else if (stages.includes("HOD")) {
    // The department's own HOD, resolved the same way the OD-proof notifier
    // does it - through the department doc rather than a role broadcast, so
    // only the right HOD is told.
    const deptSnap = request.department ? await db.collection("colleges").doc(collegeId).collection("departments")
      .where("name", "==", request.department).limit(1).get() : null;
    const hodUid = (deptSnap?.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
    if (hodUid && request.department) {
      for (const uid of new Set([hodUid, ...(await parentHeadUids(db, collegeId, request.department))])) await notify(db, collegeId, uid, "PERMISSION_REQUESTED", title, message, "/hod/leave-approvals");
    } else {
      // No sitting HOD - it still has to reach someone.
      hodUnreached = true;
    }
  }

  if (stages.includes("MANAGEMENT")) {
    await notifyRole(db, collegeId, "MANAGEMENT", "PERMISSION_REQUESTED", title, message, "/management/leave-approvals");
  }
  if (hodUnreached || stages.includes("PRINCIPAL") || stages.includes("VICE_PRINCIPAL")) {
    await notifyRole(db, collegeId, "PRINCIPAL", "PERMISSION_REQUESTED", title, message, "/principal/leave-approvals");
    await notifyRole(db, collegeId, "VICE_PRINCIPAL", "PERMISSION_REQUESTED", title, message, "/principal/leave-approvals");
  }
}

/** Tells the requester what was decided. */
export async function notifyPermissionDecision(
  db: Firestore,
  collegeId: string,
  request: NotifiablePermission,
  approved: boolean,
  deciderName: string
): Promise<void> {
  await notify(
    db,
    collegeId,
    request.uid,
    approved ? "PERMISSION_APPROVED" : "PERMISSION_REJECTED",
    approved ? "Permission Approved" : "Permission Rejected",
    `${deciderName} ${approved ? "approved" : "rejected"} your permission for ${describe(request)}.` +
      (request.decisionNote ? ` Note: ${request.decisionNote}` : "")
  );
}
