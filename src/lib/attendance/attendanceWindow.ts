import { getISTParts, istDayOfWeek } from "./istTime";

// A hardcoded weekly rule (day-of-week in IST, not the host process's local
// day), independent of the office-managed Holidays calendar
// (colleges/{id}/holidays) - that calendar plus approved leave still aren't
// cross-referenced here yet (deliberately deferred, see the
// NOT_REGISTERED/NOT_MARKED split in the attendance report routes).
export const SUNDAY_HOLIDAY_MESSAGE = "Today is Sunday — a holiday. No attendance required.";

export function isSunday(now: Date = new Date()): boolean {
  return istDayOfWeek(now) === 0;
}

// HOD/Principal/VP can only correct attendance (POST /api/college/attendance/
// manual) for the CURRENT month, and only through the 25th - a payroll-style
// cutoff. Once today passes the 25th, the whole month locks (all its days,
// not just the ones after the 25th) and becomes view-only; so does every
// prior month, always. The already-enforced "no future dates" rule means any
// reachable day in the current month is automatically <= 25 once today
// itself is <= 25, so no separate per-day-of-month check is needed on top.
export const MANUAL_EDIT_WINDOW_CLOSED_MESSAGE =
  "Attendance corrections are permitted only for the current month until the 25th. The correction period has ended, and this month's attendance is now for viewing only.";

export function isManualEditWindowOpen(recordDate: Date, now: Date = new Date()): boolean {
  // Not a real date (e.g. built from an empty date box): nothing to correct - and Intl would throw on it.
  if (Number.isNaN(recordDate.getTime())) return false;
  const record = getISTParts(recordDate);
  const today = getISTParts(now);
  return (
    record.year === today.year &&
    record.month === today.month &&
    today.day <= 25
  );
}
