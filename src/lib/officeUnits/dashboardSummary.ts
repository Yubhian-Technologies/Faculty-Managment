// Office unit head's dashboard - what one person's day reads as, and the totals. Pure (used by the page); the data
// comes from ./dashboard.ts.

import type { LeaveDayPart } from "@/lib/leave/leaveDayParts";

export type DayState = "IN" | "OUT" | "NOT_OUT" | "LEAVE" | "ON_DUTY" | "ABSENT" | "HOLIDAY" | "NOT_IN" | "NOT_DUE";

export interface DayStateInput {
  status: string;
  checkIn?: string;
  checkOut?: string;
  /** Start + grace of the person's own timings ("HH:MM"). */
  lateAfter: string;
  leavePart: LeaveDayPart | null;
  holiday: string | null;
}

/** `now` = India time "HH:MM", read only for today. */
export function dayState(row: DayStateInput, at: { isToday: boolean; now: string }): DayState {
  if (row.status === "ON_LEAVE") return "LEAVE";
  if (row.status === "ON_DUTY") return "ON_DUTY";
  if (row.checkIn) return row.checkOut ? "OUT" : at.isToday ? "IN" : "NOT_OUT";
  if (row.leavePart === "FULL") return "LEAVE";
  if (row.status === "ABSENT") return "ABSENT";
  if (row.status === "HOLIDAY" || row.status === "WEEKEND" || row.holiday) return "HOLIDAY";
  // Their time to come has not passed yet (a later shift, or a forenoon leave).
  return at.isToday && at.now <= row.lateAfter ? "NOT_DUE" : "NOT_IN";
}

export function summarizeDay(rows: (DayStateInput & { late?: boolean })[], at: { isToday: boolean; now: string }) {
  const out = { total: rows.length, expected: 0, checkedIn: 0, checkedOut: 0, late: 0, onLeave: 0, notIn: 0, notDue: 0 };
  for (const row of rows) {
    const state = dayState(row, at);
    if (row.checkIn) out.checkedIn++;
    if (row.checkIn && row.checkOut) out.checkedOut++;
    if (row.late) out.late++;
    if (state === "LEAVE") out.onLeave++;
    if (state === "NOT_IN") out.notIn++;
    if (state === "NOT_DUE") out.notDue++;
    // Who should be at work that day: anyone who came, plus anyone still owed a check-in.
    if (row.checkIn || state === "NOT_IN" || state === "NOT_DUE" || state === "ABSENT") out.expected++;
  }
  return out;
}
