// How far back a leave may start. Only Sick Leave can be applied after the day (every college). Pure and client-safe;
// the server (leave/applications POST and EDIT) is the guard.
import { dmy } from "@/lib/utils";

export const SICK_LEAVE_BACKDATE_DAYS = 3;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The earliest date a leave of this type may be applied for. */
export function earliestLeaveDate(code: string | undefined, todayISO: string): string {
  return code === "SL" ? addDays(todayISO, -SICK_LEAVE_BACKDATE_DAYS) : todayISO;
}

export function pastLeaveDateError(code: string | undefined, fromISO: string, toISO: string, todayISO: string): string | null {
  const earliest = earliestLeaveDate(code, todayISO);
  if (fromISO >= earliest && toISO >= earliest) return null;
  return code === "SL"
    ? `Sick Leave can be applied for at most ${SICK_LEAVE_BACKDATE_DAYS} days back (from ${dmy(earliest)}).`
    : "Leave cannot be applied for a date before today.";
}
