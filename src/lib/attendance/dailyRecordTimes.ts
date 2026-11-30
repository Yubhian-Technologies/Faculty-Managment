import type { AttendanceStatus } from "@/types";

// The Check In / Check Out cells of a My Attendance daily record (table and exports).
// A holiday / weekend shows "-" for both; a PAST day checked in but never checked out
// is flagged (shown as a red "-"); today's open check-in is just "-" (still at work).

const NO_TIMES: AttendanceStatus[] = ["HOLIDAY", "WEEKEND"];

export function dailyTimes(
  rec: { status: AttendanceStatus; checkIn?: string; checkOut?: string },
  isPast: boolean,
): { checkIn: string; checkOut: string; missedCheckOut: boolean } {
  if (NO_TIMES.includes(rec.status)) return { checkIn: "-", checkOut: "-", missedCheckOut: false };
  return {
    checkIn: rec.checkIn || "-",
    checkOut: rec.checkOut || "-",
    missedCheckOut: !!rec.checkIn && !rec.checkOut && isPast,
  };
}
