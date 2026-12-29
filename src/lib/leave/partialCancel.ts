// Cancelling or revoking a leave that is already under way gives back only the days not yet taken: the request stays
// APPROVED, shortened to the last day taken. Pure; the route (leave/applications/[id]) reads holidays and writes.
import { countWorkingDays } from "./dayCounter";
import { HALF_DAY_SPLIT, leaveDateKey, type LeaveSpan } from "./leaveDayParts";

const previousDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The last date of the leave already taken, or null when none is. Today counts from 1 PM (IST). */
export function lastTakenDate(req: LeaveSpan, todayISO: string, nowHHMM: string): string | null {
  const from = leaveDateKey(req.fromDate), to = leaveDateKey(req.toDate);
  if (!from || !to) return null;
  const cut = nowHHMM >= HALF_DAY_SPLIT ? todayISO : previousDay(todayISO);
  if (from > cut) return null;
  return to < cut ? to : cut;
}

export interface ShortenedLeave {
  toISO: string;
  totalDays: number;
  lopDays: number;
  /** Days to give back to the balance. */
  releaseDays: number;
  isHalfDay: boolean;
  halfDaySession?: "FN" | "AN";
  firstDayHalf?: "AN";
  lastDayHalf?: "FN";
}

/**
 * The leave cut down to what was taken. "NONE" = nothing taken (cancel it whole), "ALL" = nothing left to give back.
 */
export function shortenLeave(
  req: LeaveSpan & { totalDays: number; lopDays?: number },
  takenTo: string | null,
  holidayDates: Set<string>,
  workingDayWeights?: Map<string, number>,
): ShortenedLeave | "NONE" | "ALL" {
  const from = leaveDateKey(req.fromDate), to = leaveDateKey(req.toDate);
  if (!takenTo) return "NONE";
  if (takenTo >= to) return "ALL";
  const single = takenTo === from;
  const startsAfternoon = req.firstDayHalf === "AN";
  const isHalfDay = !!req.isHalfDay || (single && startsAfternoon);
  const firstDayHalf = !isHalfDay && startsAfternoon ? "AN" as const : undefined;
  const days = countWorkingDays(new Date(from), new Date(takenTo), holidayDates, false, workingDayWeights, { firstDayHalf });
  const totalDays = isHalfDay && days > 0 ? 0.5 : days;
  if (totalDays <= 0) return "NONE";
  if (totalDays >= req.totalDays) return "ALL";
  const committed = req.totalDays - (req.lopDays ?? 0);
  return {
    toISO: takenTo,
    totalDays,
    lopDays: Math.max(0, totalDays - committed),
    releaseDays: Math.max(0, committed - totalDays),
    isHalfDay,
    ...(isHalfDay ? { halfDaySession: req.halfDaySession ?? "AN" } : {}),
    ...(firstDayHalf ? { firstDayHalf } : {}),
  };
}
