import { istDateKey, istDayOfWeek } from "./istTime";

// A hardcoded weekly rule (day-of-week in IST, not the host process's local
// day), independent of the office-managed Holidays calendar
// (colleges/{id}/holidays) - that calendar plus approved leave still aren't
// cross-referenced here yet (deliberately deferred, see the
// NOT_REGISTERED/NOT_MARKED split in the attendance report routes).
export const SUNDAY_HOLIDAY_MESSAGE = "Today is Sunday — a holiday. No attendance required.";

export function isSunday(now: Date = new Date()): boolean {
  return istDayOfWeek(now) === 0;
}

// Staff attendance corrections (POST /api/college/attendance/manual and the unit head's) run in monthly cycles:
// each cycle covers the 25th of one month to the 26th of the next, and its days can be corrected until that 26th.
// On the 25th and 26th two cycles are open (the one closing and the one starting); from the 27th only the new one.
export const MANUAL_EDIT_WINDOW_CLOSED_MESSAGE =
  "Attendance can be corrected only within its cycle, from the 25th of a month to the 26th of the next month. This day's cycle has closed, so it is view-only.";

/** The first day ("YYYY-MM-DD") that can still be corrected on `today`. */
export function correctionWindowStart(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  // Date.UTC rolls month -1 over into December of the year before.
  return new Date(Date.UTC(year, month - 1 - (day <= 26 ? 1 : 0), 25)).toISOString().slice(0, 10);
}

export function isManualEditWindowOpen(recordDate: Date, now: Date = new Date()): boolean {
  // Not a real date (e.g. built from an empty date box): nothing to correct - and Intl would throw on it.
  if (Number.isNaN(recordDate.getTime())) return false;
  const record = istDateKey(recordDate);
  const today = istDateKey(now);
  return record >= correctionWindowStart(today) && record <= today;
}
