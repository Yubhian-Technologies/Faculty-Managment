// This project has no cron/scheduled-job infrastructure to flip an
// incomplete day to Absent right at midnight (checked: no Cloud Functions,
// no Vercel cron config). Instead, every place that reads attendanceRecords
// - self "My Attendance", HOD/Principal's daily roster report, Management's
// views - calls closeMissedCheckouts() first: any PAST day (never "today",
// which is still in progress) where the person checked in but never checked
// out gets corrected to Absent and persisted right there, so the fix sticks
// in Firestore and every subsequent viewer sees it immediately without
// redoing the check.
//
// The day is closed as NOT_CHECKED_OUT (pending - lib/attendance/pendingDay.ts), never Absent: the person gives a
// reason or applies a leave and the HOD decides. Records closed as ABSENT before this rule are read as NOT_CHECKED_OUT
// here too (in memory only, nothing rewritten), so every caller sees the same status.
import { istMidnightUTC } from "./istTime";
import { effectiveStatus, LEGACY_MISSED_CHECKOUT_REMARK, NOT_CHECKED_OUT_REMARK } from "./pendingDay";

/** @deprecated the pre-pending remark, kept only to recognise old records - see pendingDay.ts. */
export const MISSED_CHECKOUT_REMARK = LEGACY_MISSED_CHECKOUT_REMARK;

// Firestore Timestamp (has .toDate) or a plain ISO/date string, depending on
// how the record was written - every attendance route resolves this the same
// way before comparing dates.
export function toAttendanceDate(raw: unknown): Date | null {
  if (!raw) return null;
  const withToDate = raw as { toDate?: () => Date };
  if (typeof withToDate.toDate === "function") return withToDate.toDate();
  const d = new Date(raw as string);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface Correctable {
  ref: FirebaseFirestore.DocumentReference;
  // Named distinctly from AttendanceRecord's own raw `date` field (a
  // Firestore Timestamp/string) - callers pass the SAME object they'll
  // return in their response (with this resolved JS Date attached
  // alongside), so the in-place status/remarks mutation below is visible to
  // them without a separate merge step.
  resolvedDate: Date | null;
  status: string;
  checkIn?: string | null;
  checkOut?: string | null;
  remarks?: string | null;
  regularization?: unknown;
  // The older Forgot Check-Out step: an ACCEPTED reason makes the day Present with no check-out - never re-close it.
  forgotCheckOut?: { status?: string } | null;
  // Holiday check-in (holidayWork.ts): a day off the person chose to work - never closed as Absent for a missing check-out.
  holidayWork?: unknown;
  // Class-work-suspended day (suspendedDay.ts): "MAY" = a missing check-out is not followed up.
  suspendedDay?: string;
}

export async function closeMissedCheckouts<T extends Correctable>(
  db: FirebaseFirestore.Firestore,
  records: T[]
): Promise<void> {
  const now = new Date();
  const todayStart = istMidnightUTC(now);
  for (const r of records) {
    if (effectiveStatus(r) === "NOT_CHECKED_OUT" && r.status !== "NOT_CHECKED_OUT") r.status = "NOT_CHECKED_OUT";
  }

  const toFix = records.filter(
    (r) => r.status === "PRESENT" && !!r.checkIn && !r.checkOut && r.resolvedDate !== null && r.resolvedDate < todayStart
      && r.forgotCheckOut?.status !== "ACCEPTED" && !r.holidayWork && r.suspendedDay !== "MAY"
  );
  if (toFix.length === 0) return;

  const batch = db.batch();
  for (const r of toFix) {
    batch.update(r.ref, { status: "NOT_CHECKED_OUT", remarks: NOT_CHECKED_OUT_REMARK, updatedAt: now });
    r.status = "NOT_CHECKED_OUT";
    r.remarks = NOT_CHECKED_OUT_REMARK;
  }
  await batch.commit();
}
