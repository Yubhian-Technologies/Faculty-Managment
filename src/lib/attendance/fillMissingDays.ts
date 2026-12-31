import { suspendedReasonText, type PersonDay } from "./suspendedDay";
import { isSunday } from "./attendanceWindow";
import { toAttendanceDate } from "./closeMissedCheckouts";
import { istDateKey, istMidnightUTC } from "./istTime";
import { NOT_CHECKED_IN_REMARK } from "./pendingDay";
import type { AttendanceRecord } from "@/types";

interface FillContext {
  collegeId: string;
  facultyId: string;
  facultyName: string;
  department: string;
}

// Synthesizes a display-only Not Checked In / Holiday entry (never persisted to
// Firestore) for any day in [monthStart, monthEnd) that has no real
// attendanceRecords doc. A real record - a self check-in, or an HOD/
// Principal manual mark (e.g. a faculty member who genuinely worked a
// Sunday for a specific reason) - always wins and is never overridden here;
// that check runs first. Three rules apply only once a day has no real record:
//   0. A declared holiday for this person (`holidayNames`, see
//      holidayNamesByDepartment) synthesizes as Holiday with its name, whether
//      or not they had registered. It wins over a Working Day override, as
//      self check-in refuses a declared holiday regardless of one.
//   1. Sunday always synthesizes as Holiday - a fact about the calendar,
//      true whether or not the person had registered their face yet -
//      UNLESS it's in `workingDayDates` (dateKey()s of Working Day overrides
//      naming this person's own role, see workingDays.ts's
//      getWorkingDayWeightsForRole), in which case it falls through to rule 2
//      below like any other working day: they were required to be there, so
//      no record means Not Checked In, not an excused Holiday. Matches the same
//      per-role override self check-in already enforces live (see isSunday
//      and isWorkingDayForRole in check-in/route.ts).
//   2. Any other day only synthesizes as Not Checked In from the person's
//      face-registration date onward - before that, or for today/future
//      days, the day is left out entirely, exactly like a day with nothing
//      to show has always rendered.
// Approved leave is still NOT cross-referenced here (approval writes its own
// records).
export function fillMissingDays(
  realRecords: (AttendanceRecord & { id: string })[],
  monthStart: Date,
  monthEnd: Date,
  registeredAt: Date | null,
  ctx: FillContext,
  now: Date = new Date(),
  workingDayDates?: Set<string>,
  /** Declared holidays for this person ("YYYY-MM-DD" -> name, holidayNamesByDepartment): a holiday, never pending. */
  holidayNames?: Map<string, string>,
  /** Class-work-suspended days this person is listed on ("YYYY-MM-DD" -> rule, suspendedDay.ts personDays). */
  suspendedDays?: Map<string, PersonDay>
): (AttendanceRecord & { id: string })[] {
  const byKey = new Map(
    realRecords.map((r) => [istDateKey(toAttendanceDate(r.date) ?? new Date(0)), r])
  );
  const todayStart = istMidnightUTC(now);
  const regStart = registeredAt ? istMidnightUTC(registeredAt) : null;

  const filled = [...realRecords];
  // Advance one IST calendar day (a fixed 24h - India observes no DST) at a
  // time rather than mutating via local Date getters, which would drift
  // against IST-anchored monthStart/monthEnd on a host running in another
  // timezone.
  const dayMs = 24 * 60 * 60 * 1000;
  for (let cursor = monthStart.getTime(); cursor < monthEnd.getTime(); cursor += dayMs) {
    const day = new Date(cursor);
    if (day >= todayStart) continue; // today/future - not judged yet
    const key = istDateKey(day);
    if (byKey.has(key)) continue; // a real record already covers this day - always wins

    const isOverridden = workingDayDates?.has(key) ?? false;
    const declared = holidayNames?.get(key);
    const listed = suspendedDays?.get(key);
    // "May Come": not required, so the day reads as a holiday. "Must Come": required even on a holiday or Sunday.
    const optional = listed?.mode === "MAY" ? `${suspendedReasonText(listed.reason)} (May Come)` : undefined;
    const isHoliday = listed?.mode !== "MUST" && (!!optional || declared !== undefined || (isSunday(day) && !isOverridden));
    if (!isHoliday && (!regStart || day < regStart)) continue; // before registration - leave as no record

    filled.push({
      id: `synthetic_${key}`,
      collegeId: ctx.collegeId,
      facultyId: ctx.facultyId,
      facultyName: ctx.facultyName,
      department: ctx.department,
      date: day as unknown as AttendanceRecord["date"],
      status: isHoliday ? "HOLIDAY" : "NOT_CHECKED_IN",
      source: "SYSTEM",
      ...(isHoliday
        ? (optional ?? declared) ? { remarks: optional ?? declared } : {}
        : { remarks: isOverridden ? `${NOT_CHECKED_IN_REMARK} (working day override)` : NOT_CHECKED_IN_REMARK }),
      createdAt: day as unknown as AttendanceRecord["createdAt"],
      updatedAt: day as unknown as AttendanceRecord["updatedAt"],
    } as AttendanceRecord & { id: string });
  }

  return filled.sort((a, b) => {
    const da = toAttendanceDate(a.date)?.getTime() ?? 0;
    const dbv = toAttendanceDate(b.date)?.getTime() ?? 0;
    return da - dbv;
  });
}
