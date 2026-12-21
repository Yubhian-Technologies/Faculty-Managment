import { istDateKey } from "@/lib/attendance/istTime";
import { leaveDateKey } from "@/lib/leave/leaveDayParts";
import type { LeaveRequest } from "@/types/leave";

export interface RevokeActor {
  uid: string;
  role: string;
  hodDepts?: string[];
}

export type RevocableLeaveFields = Pick<
  LeaveRequest,
  | "uid"
  | "status"
  | "department"
  | "toDate"
  | "isLateAttendancePenalty"
  | "hodAction"
  | "principalAction"
  | "managementAction"
>;

/** Whether an approved leave period has not yet ended in IST (can still be cancelled/revoked). */
export function isLeavePeriodUnfinished(
  toDate: LeaveRequest["toDate"] | Date | string | null | undefined,
  todayISO: string = istDateKey(),
): boolean {
  const toKey = leaveDateKey(toDate as Parameters<typeof leaveDateKey>[0]);
  if (!toKey) return false;
  return toKey >= todayISO;
}

/** Whether an approver (HOD / Principal / Vice Principal) is authorized to revoke this approved leave. */
export function checkApproverRevokePermission(
  req: RevocableLeaveFields,
  actor: RevokeActor,
  todayISO: string = istDateKey(),
): { ok: true } | { ok: false; status: 400 | 403; error: string } {
  if (req.isLateAttendancePenalty) {
    return { ok: false, status: 400, error: "This is an automatic attendance-penalty deduction and cannot be revoked" };
  }
  if (req.status !== "APPROVED") {
    return { ok: false, status: 400, error: "Only an approved leave request can be revoked" };
  }
  if (req.uid === actor.uid) {
    return { ok: false, status: 403, error: "Use Cancel to withdraw your own leave request" };
  }
  if (!isLeavePeriodUnfinished(req.toDate, todayISO)) {
    return { ok: false, status: 400, error: "This leave has already been completed and can no longer be revoked" };
  }
  if (req.managementAction) {
    return { ok: false, status: 403, error: "Management-approved leaves can only be handled by Management" };
  }

  if (actor.role === "HOD") {
    if (req.principalAction) {
      return { ok: false, status: 403, error: "Leaves approved by Principal or Vice Principal can only be revoked at that tier" };
    }
    if (!req.hodAction || !req.department || !(actor.hodDepts ?? []).includes(req.department)) {
      return { ok: false, status: 403, error: "You do not have access to revoke this leave request" };
    }
    return { ok: true };
  }

  if (actor.role === "PRINCIPAL" || actor.role === "VICE_PRINCIPAL") {
    return { ok: true };
  }

  return { ok: false, status: 403, error: "You do not have access to revoke this leave request" };
}
