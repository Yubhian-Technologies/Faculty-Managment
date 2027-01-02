// The HOD-tier leave decision (status PENDING_HOD), shared by the HOD / Principal path (api/leave/applications/[id]
// PATCH) and the Functional Unit head (api/college/functional-units/leave/[collegeId]/[id]). Moved here unchanged from
// the [id] route: who may decide is checked by the caller; this does the decision itself.
//   Standard types (CL/SL/SCL/EL/OD): APPROVE is final - commits the balance and closes the request; REJECT releases it.
//   "Other" requests: REJECT outright, or APPROVE = tag isPaidLeave and forward to the Principal / VP.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { forwardLeave } from "@/lib/leave/forwardLeave";
import { transitionLeaveRequest } from "@/lib/leave/decisionTx";
import { LEAVE_TYPE_SEED } from "@/lib/leave/seedData";
import { syncApprovedLeaveToAttendance } from "@/lib/leave/attendanceSync";
import { notify } from "@/lib/notify";
import { emitWorkflowNotification } from "@/lib/notifications/workflowNotifications";
import { notifySubstitutes } from "@/lib/leave/periodCoverage";
import type { LeaveActionRecord, LeaveRequest } from "@/types/leave";

export interface HodStageDecider {
  uid: string;
  /** Stored as the decision's byName and the audit performedByName. */
  name: string;
  /** In the requester's notification: "your HOD" / "<name>" / "your unit head (<name>)". */
  toRequester: string;
  /** In the Principal's notification of a forwarded "Other": "their HOD" / "<name>" / "their unit head (<name>)". */
  toPrincipal: string;
  /** Set when the Functional Unit head decides (recorded on the decision). */
  unit?: { unitId: string; unitName: string };
}

export interface HodStageResult { status: number; body: Record<string, unknown> }

export async function decideHodStageLeave(args: {
  db: Firestore;
  collegeId: string;
  id: string;
  req: LeaveRequest;
  /** Anything but REJECT approves (as the route always did). */
  action: string;
  remarks?: string;
  isPaidLeave?: unknown;
  decider: HodStageDecider;
  now?: Date;
}): Promise<HodStageResult> {
  const { db, collegeId, id, req, action, remarks, decider } = args;
  const now = args.now ?? new Date();
  const year = (req.fromDate as unknown as { toDate(): Date }).toDate().getFullYear();

  const actionRecord: LeaveActionRecord = {
    action: action === "APPROVE" ? "APPROVED" : "REJECTED",
    by: decider.uid, byName: decider.name, at: now as unknown as LeaveActionRecord["at"],
    ...(remarks ? { remarks } : {}),
    ...(decider.unit ? { byUnitHead: decider.unit } : {}),
  };

  if (action === "REJECT") {
    const rejectedType = req.leaveTypeCode ? LEAVE_TYPE_SEED.find((t) => t.code === req.leaveTypeCode) : undefined;
    await transitionLeaveRequest({
      db, collegeId, id,
      expected: { status: req.status, updatedAt: req.updatedAt },
      balance: req.leaveTypeCode && rejectedType && !rejectedType.rules.unlimited
        ? { kind: "RELEASE_PENDING", uid: req.uid, code: req.leaveTypeCode, year, days: req.totalDays }
        : undefined,
      buildUpdate: () => ({ status: "REJECTED", hodAction: actionRecord, updatedAt: now }),
    });
    await writeAuditLogSafe(db, collegeId, { action: "LEAVE_REJECTED", performedBy: decider.uid, performedByName: decider.name, targetId: id, details: decider.unit ? { unitHead: decider.unit.unitName } : {} });
    await notify(db, collegeId, req.uid, "LEAVE_REJECTED", "Leave Request Rejected",
      `Your leave request for ${req.totalDays} day(s) was rejected by ${decider.toRequester}.`, "/panel/leave");
    return { status: 200, body: { ok: true } };
  }

  // APPROVE. Naming a NEW substitute is a separate step (PROPOSE_COVERAGE) - that person must accept first.
  if (req.pendingPeriodSubstitutions?.length) {
    return { status: 400, body: { error: "Some substitute changes on this request are still awaiting acceptance" } };
  }
  // A two-step rule: this step only passes it on to the approver.
  if (req.forwardTo) {
    return forwardLeave({ db, collegeId, id, req, by: { uid: decider.uid, name: decider.name }, remarks, isPaidLeave: args.isPaidLeave, now });
  }
  if (req.isOtherRequest) {
    if (typeof args.isPaidLeave !== "boolean") {
      return { status: 400, body: { error: "isPaidLeave is required to forward an Other request" } };
    }
    const isPaidLeave = args.isPaidLeave;
    actionRecord.isPaidLeave = isPaidLeave;
    // PENDING_VICE_PRINCIPAL keeps both the Principal and the Vice Principal eligible (see types/leave.ts).
    await transitionLeaveRequest({
      db, collegeId, id,
      expected: { status: req.status, updatedAt: req.updatedAt },
      buildUpdate: () => ({ status: "PENDING_VICE_PRINCIPAL", approverStages: FieldValue.delete(), isPaidLeave, hodAction: actionRecord, updatedAt: now }),
    });
    await writeAuditLogSafe(db, collegeId, { action: "LEAVE_HOD_FORWARDED", performedBy: decider.uid, performedByName: decider.name, targetId: id, details: { isPaidLeave, ...(decider.unit ? { unitHead: decider.unit.unitName } : {}) } });
    const principalsSnap = await findUsersSnapshot(db, collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);
    for (const p of principalsSnap.docs) {
      await emitWorkflowNotification({
        db, collegeId, toUid: p.id,
        type: "LEAVE_PENDING_APPROVAL",
        title: "Leave Request Awaiting Approval",
        message: `${req.employeeName}'s "Other" leave request (${isPaidLeave ? "paid" : "unpaid"}) was forwarded by ${decider.toPrincipal} and needs your decision.`,
        link: "/principal/leave-approvals",
        entityType: "leaveRequest", entityId: id,
        dedupeKey: `leave-request-review:${id}:${p.id}`,
      });
    }
    return { status: 200, body: { ok: true } };
  }

  // Standard type - final. Insufficient balance never blocks this: the excess becomes Loss of Pay. Status precondition,
  // balance commit and APPROVED land in one transaction (decisionTx.ts).
  const periodSubstitutions = req.periodSubstitutions;
  const approvedType = req.leaveTypeCode ? LEAVE_TYPE_SEED.find((t) => t.code === req.leaveTypeCode) : undefined;
  const { lopDays } = await transitionLeaveRequest({
    db, collegeId, id,
    expected: { status: req.status, updatedAt: req.updatedAt },
    balance: req.leaveTypeCode && approvedType && !approvedType.rules.unlimited
      ? { kind: "COMMIT_SPLIT", uid: req.uid, code: req.leaveTypeCode, year, days: req.totalDays, leaveType: approvedType }
      : undefined,
    buildUpdate: (r) => ({
      status: "APPROVED", hodAction: actionRecord, lopDays: r.lopDays, updatedAt: now,
      ...(periodSubstitutions ? { periodSubstitutions } : {}),
      // An approved OD stays PAID only once the duty is evidenced (lib/leave/odProof.ts).
      ...(req.leaveTypeCode === "OD" ? { odProofRequired: true } : {}),
    }),
  });
  await writeAuditLogSafe(db, collegeId, { action: "LEAVE_HOD_APPROVED", performedBy: decider.uid, performedByName: decider.name, targetId: id, details: { lopDays, ...(decider.unit ? { unitHead: decider.unit.unitName } : {}) } });
  await notify(db, collegeId, req.uid, "LEAVE_APPROVED", "Leave Request Approved",
    `Your leave request for ${req.totalDays} day(s) was approved by ${decider.toRequester}` +
      (lopDays > 0 ? ` — ${lopDays} day(s) exceed your balance and will be treated as Loss of Pay.` : "."),
    "/panel/leave");
  await notifySubstitutes(db, collegeId, { ...req, periodSubstitutions });
  await syncApprovedLeaveToAttendance(db, collegeId, req, id);
  return { status: 200, body: { ok: true } };
}
