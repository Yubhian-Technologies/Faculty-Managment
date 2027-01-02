import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notifyPendingApprover } from "@/lib/leave/adjustmentRequests";
import { approverStageToStatus } from "@/lib/leave/approvalRouting";
import { transitionLeaveRequest } from "@/lib/leave/decisionTx";
import { notify } from "@/lib/notify";
import { resolveWorkflowNotifications } from "@/lib/notifications/workflowNotifications";
import type { LeaveForwardRecord, LeaveRequest } from "@/types/leave";

/** The forwarder's step in a two-step rule: the request moves to its approver. Nothing is approved and no balance changes. */
export async function forwardLeave(args: {
  db: Firestore;
  collegeId: string;
  id: string;
  req: LeaveRequest;
  by: { uid: string; name: string };
  remarks?: string;
  isPaidLeave?: unknown;
  now?: Date;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { db, collegeId, id, req, by } = args;
  const to = req.forwardTo;
  if (!to) return { status: 400, body: { error: "This request does not need to be forwarded." } };
  if (req.pendingPeriodSubstitutions?.length) {
    return { status: 400, body: { error: "Some substitute changes on this request are still awaiting acceptance" } };
  }
  if (req.isOtherRequest && typeof args.isPaidLeave !== "boolean") {
    return { status: 400, body: { error: "Select paid or unpaid before forwarding." } };
  }
  const now = args.now ?? new Date();
  const { FieldValue } = await import("firebase-admin/firestore");
  const remarks = args.remarks?.trim();
  const forwardAction: LeaveForwardRecord = {
    by: by.uid, byName: by.name, at: now as unknown as LeaveForwardRecord["at"], ...(remarks ? { remarks } : {}),
  };
  const paid = req.isOtherRequest ? { isPaidLeave: args.isPaidLeave as boolean } : {};
  const status = approverStageToStatus(to.stage);
  await transitionLeaveRequest({
    db, collegeId, id,
    expected: { status: req.status, updatedAt: req.updatedAt },
    buildUpdate: () => ({
      status, forwardAction, ...paid, updatedAt: now,
      forwardTo: FieldValue.delete(), approverStages: FieldValue.delete(),
      approverPost: to.approverPost ?? FieldValue.delete(),
    }),
  });
  await writeAuditLogSafe(db, collegeId, { action: "LEAVE_FORWARDED", performedBy: by.uid, performedByName: by.name, targetId: id, details: { to: to.title, ...paid } });
  // The forward is saved: a notification that fails must not read as a failed forward.
  try {
    await resolveWorkflowNotifications({ db, collegeId, entityType: "leaveRequest", entityId: id });
    await notifyPendingApprover(db, collegeId, status,
      { ...req, ...paid, approverStages: undefined, approverPost: to.approverPost, forwardTo: undefined }, { note: `Forwarded by ${by.name}.` });
    await notify(db, collegeId, req.uid, "LEAVE_FORWARDED", "Leave Request Forwarded",
      `${by.name} forwarded your leave request for ${req.totalDays} day(s) to the ${to.title}. It is not approved yet.`, "/panel/leave");
  } catch (err) {
    console.error("[forwardLeave notify]", id, err);
  }
  return { status: 200, body: { ok: true, forwarded: true } };
}
