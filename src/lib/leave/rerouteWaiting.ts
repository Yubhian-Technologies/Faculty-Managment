import { FieldValue, type Firestore, type Timestamp } from "firebase-admin/firestore";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { notifyPendingApprover } from "@/lib/leave/adjustmentRequests";
import { approverStageToStatus, resolveApproverStages, type LeaveApprovalRouting } from "@/lib/leave/approvalRouting";
import { isExpiredPending } from "@/lib/leave/expiry";
import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { resolveLeaveTarget, unitStagesForStaff } from "@/lib/leave/leaveTarget";
import { ownRequestRoles } from "@/lib/leave/officeSeat";
import { notifyPermissionRequested } from "@/lib/leave/permissionNotify";
import { resolveLeaveType } from "@/lib/leave/resolveLeaveTypes";
import { normalizeStoredRole, orderHeldRoles } from "@/lib/roles/seatRoles";
import type { LeaveApproverStage, LeaveRequest } from "@/types/leave";
import { PENDING_PERMISSION_STATUSES, type PermissionRequest } from "@/types/permission";

const sameStages = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((s) => b.includes(s));

/**
 * After the routing is saved: every request still waiting for its first decision moves to whoever the new routing names,
 * for the roles that changed. A request somebody has already acted on (an HOD-forwarded "Other") stays where it is.
 * One request failing (or changing meanwhile) never stops the others.
 */
export async function rerouteWaitingRequests(
  db: Firestore,
  collegeId: string,
  routing: LeaveApprovalRouting,
  changedRoles: ReadonlySet<string>,
  /** Approval by post as now saved, and whether those rules changed (then every waiting leave is looked at again). */
  posts: { postRouting?: Record<string, string>; changed?: boolean } = {},
): Promise<{ leaves: number; permissions: number; failed: number }> {
  const college = db.collection("colleges").doc(collegeId);
  const moved = { leaves: 0, permissions: 0, failed: 0 };
  const [settings, groupPolicy] = await Promise.all([loadCollegeSettings(db, collegeId), loadGroupLeavePolicy(db)]);

  const leaves = await college.collection("leaveRequests")
    .where("status", "in", ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"])
    .get();
  for (const doc of leaves.docs) {
    try {
      const req = { id: doc.id, ...doc.data() } as LeaveRequest;
      const accepting = req.status === "PENDING_ACCEPTANCE";
      const current = accepting ? req.postAcceptanceStatus : req.status;
      if (!current || req.hodAction || req.forwardAction || isExpiredPending(req)) continue;
      const user = (await college.collection("users").doc(req.uid).get()).data() as { role?: string; seatRoles?: string[] } | undefined;
      if (!user?.role) continue;
      const held = orderHeldRoles(user.role, user.seatRoles ?? []);
      if (!posts.changed && !held.some((r) => changedRoles.has(r))) continue;
      // Waiting requests are never approved by a settings change: an "Approved Automatically" rule applies to new ones.
      const { stages, unitRoute, approverPost, forwardTo } = await resolveLeaveTarget(db, collegeId, {
        uid: req.uid, routing, postRouting: posts.postRouting, heldRoles: held, fallbackRole: normalizeStoredRole(user.role), department: req.department,
        leaveType: req.leaveTypeCode ? resolveLeaveType(settings.leaveTypeRuleOverrides, req.leaveTypeCode, groupPolicy) : null,
        totalDays: req.totalDays, year: (req.fromDate as unknown as Timestamp).toDate().getFullYear(),
      });
      const next = approverStageToStatus(stages[0]);
      const before: string[] = req.approverStages ?? [current];
      const after: string[] = stages.length > 1 ? stages : [next];
      if (next === current && sameStages(before, after) && approverPost?.seatId === req.approverPost?.seatId
        && forwardTo?.stage === req.forwardTo?.stage && forwardTo?.approverPost?.seatId === req.forwardTo?.approverPost?.seatId) continue;
      // Refused if anyone decided or edited it since it was read.
      await doc.ref.update({
        ...(accepting ? { postAcceptanceStatus: next } : { status: next }),
        approverStages: stages.length > 1 ? stages : FieldValue.delete(),
        unitRoute: unitRoute ?? FieldValue.delete(),
        approverPost: approverPost ?? FieldValue.delete(),
        forwardTo: forwardTo ?? FieldValue.delete(),
        updatedAt: new Date(),
      }, { lastUpdateTime: doc.updateTime });
      moved.leaves++;
      if (!accepting) {
        await notifyPendingApprover(db, collegeId, next, { ...req, approverStages: stages, unitRoute: unitRoute ?? undefined, approverPost, forwardTo });
      }
    } catch (err) {
      moved.failed++;
      console.error("[reroute leave]", doc.id, err);
    }
  }

  const permissions = await college.collection("permissionRequests").where("status", "in", PENDING_PERMISSION_STATUSES).get();
  for (const doc of permissions.docs) {
    try {
      const req = { id: doc.id, ...doc.data() } as PermissionRequest & { id: string; role?: string };
      // An office unit's request follows the unit's own settings, not the college's routing.
      if (!req.role || req.unitRoute?.office) continue;
      const { role } = await ownRequestRoles(db, collegeId, req.uid, [], req.role);
      if (!changedRoles.has(role) && !changedRoles.has(req.role)) continue;
      const stages: LeaveApproverStage[] = await unitStagesForStaff(db, collegeId, req.uid, routing, role,
        resolveApproverStages(routing, role, await departmentHasHod(db, collegeId, req.department)));
      const next = approverStageToStatus(stages[0]);
      if (next === req.status && sameStages(req.approverStages ?? [req.approverStage], stages)) continue;
      const unitRoute = stages.includes("HOD") ? await resolveUnitRoute(db, collegeId, req.uid) : null;
      await doc.ref.update({
        status: next,
        approverStage: stages[0],
        approverStages: stages.length > 1 ? stages : FieldValue.delete(),
        chain: [stages[0]],
        stageIndex: 0,
        pendingKey: `${stages[0]}|${stages[0] === "HOD" ? req.department ?? "" : "*"}`,
        unitRoute: unitRoute ?? FieldValue.delete(),
        updatedAt: new Date(),
      }, { lastUpdateTime: doc.updateTime });
      moved.permissions++;
      await notifyPermissionRequested(db, collegeId, { ...req, status: next, approverStages: stages, unitRoute: unitRoute ?? undefined });
    } catch (err) {
      moved.failed++;
      console.error("[reroute permission]", doc.id, err);
    }
  }
  return moved;
}
