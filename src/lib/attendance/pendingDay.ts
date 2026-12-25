// A faculty / staff day with a missing punch is never Absent by itself: it is PENDING until the person gives a reason
// or applies a leave for it and the HOD decides (Present, Half Day, a leave, or Loss of Pay - see regularization.ts).
//   NOT_CHECKED_IN  - a past working day with no check-in (synthesized by fillMissingDays, never stored)
//   NOT_CHECKED_OUT - checked in, never checked out (stored by closeMissedCheckouts, check-in kept)
// Records saved before this rule (status ABSENT + the old missed-check-out remark, never decided) read as
// NOT_CHECKED_OUT through effectiveStatus - nothing stored is rewritten. So does a day sent through the old Forgot
// Check-Out step and still waiting (ABSENT + `forgotCheckOut.status` PENDING): it is decided like any other. A real ABSENT now comes only from an HOD's
// LOP decision or a manual mark. Payroll counts a pending day as Loss of Pay until it is decided.

export const PENDING_STATUSES = ["NOT_CHECKED_IN", "NOT_CHECKED_OUT"] as const;
export type PendingStatus = (typeof PENDING_STATUSES)[number];

/** The remark closeMissedCheckouts stored before this rule (kept word for word: old records are matched on it). */
export const LEGACY_MISSED_CHECKOUT_REMARK = "Attendance portal closed — checked in but not checked out, so marked as absent";
export const NOT_CHECKED_OUT_REMARK = "Checked in but not checked out - waiting for a reason or leave";
export const NOT_CHECKED_IN_REMARK = "No check-in recorded - waiting for a reason or leave";

export const isPendingStatus = (status: unknown): status is PendingStatus =>
  status === "NOT_CHECKED_IN" || status === "NOT_CHECKED_OUT";

interface StatusLike { status?: unknown; remarks?: unknown; regularization?: unknown; forgotCheckOut?: { status?: unknown } | null }

/** The status a record should be read as: an undecided legacy missed check-out is NOT_CHECKED_OUT. */
export function effectiveStatus(rec: StatusLike): string {
  const status = typeof rec.status === "string" ? rec.status : "";
  if (status === "ABSENT" && !rec.regularization
    && (rec.remarks === LEGACY_MISSED_CHECKOUT_REMARK || rec.forgotCheckOut?.status === "PENDING")) return "NOT_CHECKED_OUT";
  return status;
}
