import type { Firestore } from "firebase-admin/firestore";
import { LEAVE_TYPE_SEED } from "@/lib/leave/seedData";
import { transitionLeaveRequest, type BalanceEffect } from "@/lib/leave/decisionTx";
import { notify } from "@/lib/notify";
import { resolveWorkflowNotifications } from "@/lib/notifications/workflowNotifications";
import { notifySubstitutes } from "@/lib/leave/periodCoverage";
import { syncApprovedLeaveToAttendance } from "@/lib/leave/attendanceSync";
import type { LeaveRequest, LeaveActionRecord } from "@/types/leave";

// AUTO: a leadership post holder's own leave, approved on submission (lib/leave/autoApprove.ts).
export type FinalStageDecider = "PRINCIPAL" | "MANAGEMENT" | "AUTO";

// Shared by the two "top of the chain" decision stages - Principal/Vice
// Principal on PENDING_PRINCIPAL (applications/[id]/route.ts) and Management
// on PENDING_MANAGEMENT, a Principal's own leave (management/leave-approvals/
// [id]/route.ts). Same balance-commit/release + audit + notify shape; only
// the actor's role label and which action-record field it's stamped into
// differ. Callers own their own authorization checks (role, self-approval
// guards, status match) before calling this - it assumes the decision is
// already validated as allowed.
export async function decideFinalStageLeave(params: {
  db: Firestore;
  collegeId: string;
  id: string;
  req: LeaveRequest;
  action: "APPROVE" | "REJECT";
  remarks?: string;
  decidedByUid: string;
  decidedByEmail?: string;
  decider: FinalStageDecider;
  /** AUTO only: the requester's post ("Registrar"). */
  postTitle?: string;
  // Other requests that reach this stage still untagged (isPaidLeave
  // undefined) - i.e. the submitter skipped the HOD stage entirely (a
  // Vice Principal's own Other leave landing at PENDING_PRINCIPAL, or a
  // Principal's own landing at PENDING_MANAGEMENT) - need this decider to
  // tag paid/unpaid themselves, since there's no HOD in the chain to have
  // done it already. Callers validate it's present before calling (see
  // applications/[id]/route.ts and management/leave-approvals/[id]/route.ts).
  // Ignored when req.isPaidLeave is already set (an HOD already tagged it).
  isPaidLeave?: boolean;
}): Promise<{ lopDays: number }> {
  const { db, collegeId, id, req, action, remarks, decidedByUid, decidedByEmail, decider, isPaidLeave } = params;
  const now = new Date();
  const year = (req.fromDate as unknown as { toDate(): Date }).toDate().getFullYear();
  const auto = decider === "AUTO";
  const roleLabel = auto ? `${params.postTitle} (approved on submission)` : decider === "PRINCIPAL" ? "Principal" : "Management";
  const actionField = decider === "MANAGEMENT" ? "managementAction" : "principalAction";
  // Only newly tagged here, not an HOD-forwarded re-tag - req.isPaidLeave
  // being set already means an HOD decided it upstream.
  const newlyTaggedPaidLeave =
    action === "APPROVE" && req.isOtherRequest && req.isPaidLeave === undefined && isPaidLeave !== undefined
      ? isPaidLeave
      : undefined;

  const actionRecord: LeaveActionRecord = {
    action: action === "APPROVE" ? "APPROVED" : "REJECTED",
    by: decidedByUid, byName: decidedByEmail || roleLabel, at: now as unknown as LeaveActionRecord["at"],
    ...(remarks ? { remarks } : {}),
    ...(newlyTaggedPaidLeave !== undefined ? { isPaidLeave: newlyTaggedPaidLeave } : {}),
  };

  // The status precondition, the balance change and the status update commit
  // together (decisionTx.ts) - a second decider acting on the same request, or
  // a failed status update, can no longer double-deduct or strand a deduction.
  // Throws LeaveStateConflictError when the request is no longer what `req`
  // says it is; callers map that to a 409.
  const trackedType = req.leaveTypeCode ? LEAVE_TYPE_SEED.find((t) => t.code === req.leaveTypeCode) : undefined;
  const tracked = !!trackedType && !trackedType.rules.unlimited;
  const expected = { status: req.status, updatedAt: req.updatedAt };

  let lopDays = 0;
  if (action === "REJECT") {
    const balance: BalanceEffect | undefined = tracked
      ? { kind: "RELEASE_PENDING", uid: req.uid, code: req.leaveTypeCode!, year, days: req.totalDays }
      : undefined;
    await transitionLeaveRequest({
      db, collegeId, id, expected, balance,
      buildUpdate: () => ({ status: "REJECTED", [actionField]: actionRecord, updatedAt: now }),
    });
  } else {
    // Insufficient balance never blocks this - the excess becomes Loss of Pay.
    const balance: BalanceEffect | undefined = tracked
      ? { kind: "COMMIT_SPLIT", uid: req.uid, code: req.leaveTypeCode!, year, days: req.totalDays, leaveType: trackedType! }
      : undefined;
    ({ lopDays } = await transitionLeaveRequest({
      db, collegeId, id, expected, balance,
      buildUpdate: (r) => ({
        status: "APPROVED",
        [actionField]: actionRecord,
        lopDays: r.lopDays,
        updatedAt: now,
        ...(newlyTaggedPaidLeave !== undefined ? { isPaidLeave: newlyTaggedPaidLeave } : {}),
        // Same OD proof obligation the HOD approval path stamps - this branch
        // covers an HOD's own OD (Principal-decided) and a Principal's own
        // (Management-decided). See lib/leave/odProof.ts.
        ...(req.leaveTypeCode === "OD" ? { odProofRequired: true } : {}),
      }),
    }));
  }

  await db.collection("colleges").doc(collegeId).collection("auditLogs").add({
    collegeId,
    action: action === "APPROVE"
      ? (auto ? "LEAVE_AUTO_APPROVED" : decider === "PRINCIPAL" ? "LEAVE_PRINCIPAL_APPROVED" : "LEAVE_MANAGEMENT_APPROVED")
      : "LEAVE_REJECTED",
    performedBy: decidedByUid, performedByName: decidedByEmail || roleLabel, targetId: id, details: { lopDays }, timestamp: now,
  });

  await resolveWorkflowNotifications({ db, collegeId, entityType: "leaveRequest", entityId: id });
  await notify(
    db, collegeId, req.uid,
    action === "APPROVE" ? "LEAVE_APPROVED" : "LEAVE_REJECTED",
    action === "APPROVE" ? "Leave Request Approved" : "Leave Request Rejected",
    `Your leave request for ${req.totalDays} day(s) was ${action === "APPROVE" ? "approved" : "rejected"}${auto ? "" : ` by ${roleLabel}`}` +
      (action === "APPROVE" && lopDays > 0 ? ` — ${lopDays} day(s) exceed your balance and will be treated as Loss of Pay.` : "."),
    "/panel/leave"
  );
  if (action === "APPROVE") {
    await notifySubstitutes(db, collegeId, req);
    await syncApprovedLeaveToAttendance(db, collegeId, req, id);
  }

  return { lopDays };
}
