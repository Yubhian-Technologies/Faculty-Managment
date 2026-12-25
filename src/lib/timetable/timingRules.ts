import type { BreakConfig } from "@/types";

// The shape of a course-year's college day (courseYearTimings), shared by the form, the copy action and the API.

export interface DayShape {
  collegeStartTime: string;
  collegeEndTime: string;
  numberOfPeriods: number;
  periodDurationMinutes: number;
  lunchBreak?: BreakConfig | null;
  shortBreaks?: BreakConfig[] | null;
}

/** Why these breaks can't be saved, or null. A lunch of 0 minutes means no lunch break. */
export function breakError(numberOfPeriods: number, lunchBreak?: BreakConfig | null, shortBreaks?: BreakConfig[] | null): string | null {
  if (!Number.isInteger(numberOfPeriods) || numberOfPeriods < 1) return "Number of Teaching Periods must be 1 or more.";
  const breaks = [
    ...(lunchBreak && lunchBreak.durationMinutes !== 0 ? [{ name: "Lunch Break", ...lunchBreak }] : []),
    ...(shortBreaks ?? []).map((b, i) => ({ name: `Short Break ${i + 1}`, ...b })),
  ];
  const taken = new Map<number, string>();
  for (const b of breaks) {
    if (!Number.isInteger(b.durationMinutes) || b.durationMinutes < 1) return `${b.name}: enter a duration of 1 minute or more.`;
    if (numberOfPeriods < 2) return `${b.name}: a break needs at least 2 periods in the day.`;
    if (!Number.isInteger(b.afterPeriod) || b.afterPeriod < 1 || b.afterPeriod >= numberOfPeriods) {
      return `${b.name}: After Period # must be from 1 to ${numberOfPeriods - 1}.`;
    }
    const other = taken.get(b.afterPeriod);
    if (other) return `${b.name} and ${other} are both after period ${b.afterPeriod}. Keep one of them there.`;
    taken.set(b.afterPeriod, b.name);
  }
  return null;
}

const breakKey = (b?: BreakConfig | null) => (b ? `${b.afterPeriod}:${b.durationMinutes}` : "");

/** True when a save changes the day's shape, so period-by-period times set earlier no longer fit. */
export function dayShapeChanged(before: DayShape, after: DayShape): boolean {
  return (
    before.collegeStartTime !== after.collegeStartTime ||
    before.collegeEndTime !== after.collegeEndTime ||
    before.numberOfPeriods !== after.numberOfPeriods ||
    before.periodDurationMinutes !== after.periodDurationMinutes ||
    breakKey(before.lunchBreak) !== breakKey(after.lunchBreak) ||
    (before.shortBreaks ?? []).map(breakKey).join() !== (after.shortBreaks ?? []).map(breakKey).join()
  );
}
