import type { LeaveRequest, LeaveRequestStatus } from "@/types/leave";

const TERMINAL_STATUSES: ReadonlySet<LeaveRequestStatus> = new Set(["APPROVED", "REJECTED", "CANCELLED", "REVOKED", "EXPIRED"]);

// A request is still editable by its own requester exactly while no approver
// in its chain has acted yet - covers PENDING_ACCEPTANCE (nobody named has
// even accepted a substitute/handover pick yet) and whichever single
// PENDING_* stage it's currently sitting in before THAT stage's approver
// decides. No routing recomputation needed: hodAction/principalAction/
// managementAction (types/leave.ts) are only ever set once that tier
// actually decides, and PENDING_VICE_PRINCIPAL's decision is recorded under
// principalAction too (see applications/[id]/route.ts) - so "none of these
// three are set" is equivalent to "still awaiting its first decision"
// regardless of which stage the request started at.
/** The days a request covers, as the edit form sends them. */
export interface LeaveDates {
  fromDate: string; // YYYY-MM-DD
  toDate: string;
  isHalfDay?: boolean;
  halfDaySession?: string | null;
  firstDayHalf?: string | null;
  lastDayHalf?: string | null;
}

/** True when an edit would move the request to other dates or another half. Stored dates are UTC midnight of the day. */
export function leaveDatesChanged(stored: Pick<LeaveRequest, "fromDate" | "toDate" | "isHalfDay" | "halfDaySession" | "firstDayHalf" | "lastDayHalf">, next: LeaveDates): boolean {
  const day = (v: unknown) => ((v as { toDate?: () => Date }).toDate?.() ?? new Date(v as string | Date)).toISOString().slice(0, 10);
  if (day(stored.fromDate) !== next.fromDate || day(stored.toDate) !== next.toDate) return true;
  if (!!stored.isHalfDay !== !!next.isHalfDay) return true;
  // The session means something only on a half day, the ends only on a range (an old value may be left on the record).
  if (stored.isHalfDay) return stored.halfDaySession !== next.halfDaySession;
  return (stored.firstDayHalf ?? null) !== (next.firstDayHalf || null) || (stored.lastDayHalf ?? null) !== (next.lastDayHalf || null);
}

export function isLeaveRequestEditable(request: Pick<LeaveRequest, "status" | "hodAction" | "principalAction" | "managementAction" | "forwardAction">): boolean {
  if (TERMINAL_STATUSES.has(request.status)) return false;
  return !request.forwardAction && !request.hodAction && !request.principalAction && !request.managementAction;
}
