import type { Firestore } from "firebase-admin/firestore";
import type { UserRole } from "@/types/core";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { isWorkingDayForRole } from "@/lib/attendance/workingDays";
import { facultyDepartmentOf, getHolidayNameForDate } from "@/lib/leave/holidaysCount";

// Holiday check-in: coming to college on a day off is allowed and optional. The person gives a reason at check-in and
// the day is recorded as an "Extra Day Worked" (reports only - no leave balance, no payroll effect, no approval).

export const HOLIDAY_WORK_REASON_MIN = 3;
export const HOLIDAY_WORK_REASON_MAX = 300;
export const HOLIDAY_WORK_REASON_REQUIRED = "HOLIDAY_WORK_REASON_REQUIRED";

export type DayOffKind = "HOLIDAY" | "SUNDAY";
export interface DayOff { kind: DayOffKind; name: string }

/**
 * A day off has no cut-off: the person may come at any time. Stored as the record's `lateAfter`, so every screen and
 * report that judges Late from the record (lateStatus.ts isLateCheckIn, ~40 readers) shows a holiday check-in on time.
 */
export const HOLIDAY_WORK_LATE_AFTER = "23:59";

/** What a self check-in on a day off stores on the attendance record. */
export interface HolidayWork { reason: string; kind: DayOffKind; name: string }

/** Pure: a declared holiday wins over a plain Sunday; a Sunday the person's role is declared to work is not off. */
export function dayOffOf(o: { holidayName: string | null; sunday: boolean; workingSunday: boolean }): DayOff | null {
  if (o.holidayName) return { kind: "HOLIDAY", name: o.holidayName };
  if (o.sunday && !o.workingSunday) return { kind: "SUNDAY", name: "Sunday" };
  return null;
}

/** Why `date` is a day off for this person (declared holiday incl. branch-only ones, or Sunday), or null on a working day. */
export async function dayOffFor(db: Firestore, collegeId: string, date: Date, uid: string, role: UserRole): Promise<DayOff | null> {
  const sunday = isSunday(date);
  const [holidayName, workingSunday] = await Promise.all([
    facultyDepartmentOf(db, collegeId, uid).then((dept) => getHolidayNameForDate(db, collegeId, date, dept)),
    sunday ? isWorkingDayForRole(db, collegeId, date, role) : Promise.resolve(false),
  ]);
  return dayOffOf({ holidayName, sunday, workingSunday });
}

/** The reason typed at check-in, or null when it is missing or outside 3-300 characters. */
export function cleanHolidayReason(raw: unknown): string | null {
  const v = typeof raw === "string" ? raw.trim() : "";
  return v.length >= HOLIDAY_WORK_REASON_MIN && v.length <= HOLIDAY_WORK_REASON_MAX ? v : null;
}

/** An Extra Day Worked counts once the person has checked in AND out (a day with no check-out is shown, not counted). */
export function countsAsExtraDay(r: { holidayWork?: unknown; checkIn?: string | null; checkOut?: string | null }): boolean {
  return !!r.holidayWork && !!r.checkIn && !!r.checkOut;
}

/** The line reports show for a holiday-work day, e.g. "Extra Day Worked - Diwali: lab work". */
export function extraDayRemark(r: { holidayWork?: { reason?: string; name?: string } | null }): string | null {
  const h = r.holidayWork;
  if (!h) return null;
  return `Extra Day Worked - ${h.name ?? "Holiday"}${h.reason ? `: ${h.reason}` : ""}`;
}
