// After-college periods: one college-wide list of periods held after the college day, used by Honors / Minor classes.
// Saved in settings/afterCollegePeriods and copied onto every courseYearTimings document as `afterPeriods`, so each
// place that reads a timing knows their clock times with no extra read. They are NOT part of `periods` /
// `numberOfPeriods`: day grids and period counts don't change, only a lookup by period number finds them.
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import type { CourseYearTiming, PeriodTiming } from "@/types";

export const MAX_AFTER_PERIODS = 4;

/** Every period of a course-year that has a clock time: the day's own, then the after-college ones. */
export function periodsOfTiming(
  timing: Pick<CourseYearTiming, "periods" | "collegeStartTime" | "numberOfPeriods" | "periodDurationMinutes" | "lunchBreak" | "shortBreaks" | "afterPeriods">,
): PeriodTiming[] {
  const day = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  return timing.afterPeriods?.length ? [...day, ...timing.afterPeriods] : day;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Checks and numbers the list the College Office saves. A period keeps its number (classes are placed by it); a new one
 * takes the next number above every course-year's day.
 */
export function cleanAfterPeriods(
  raw: unknown,
  existing: PeriodTiming[],
  day: { maxPeriods: number; latestEnd: string },
): { ok: true; periods: PeriodTiming[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Enter the after-college periods." };
  if (raw.length > MAX_AFTER_PERIODS) return { ok: false, error: `Add at most ${MAX_AFTER_PERIODS} after-college periods.` };
  const rows = (raw as { period?: unknown; startTime?: unknown; endTime?: unknown }[])
    .map((r) => ({ period: Number(r?.period), startTime: String(r?.startTime ?? ""), endTime: String(r?.endTime ?? "") }))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const known = new Set(existing.map((p) => p.period));
  let next = Math.max(day.maxPeriods, ...existing.map((p) => p.period));
  const periods: PeriodTiming[] = [];
  for (const r of rows) {
    if (!TIME_RE.test(r.startTime) || !TIME_RE.test(r.endTime) || r.endTime <= r.startTime) {
      return { ok: false, error: "Enter a Start Time and a later End Time for every period." };
    }
    if (day.latestEnd && r.startTime < day.latestEnd) {
      return { ok: false, error: `After-college periods start at or after ${day.latestEnd}, when the college day ends.` };
    }
    if (periods.length && r.startTime < periods[periods.length - 1].endTime) return { ok: false, error: "After-college periods must not overlap." };
    periods.push({ period: known.has(r.period) ? r.period : ++next, startTime: r.startTime, endTime: r.endTime });
  }
  return { ok: true, periods };
}

/** Why a course-year day of `numberOfPeriods` periods can't be saved: it would reuse an after-college period's number. */
export function dayPeriodClash(numberOfPeriods: number, after: PeriodTiming[] | undefined): string | null {
  const first = after?.length ? Math.min(...after.map((p) => p.period)) : null;
  return first != null && numberOfPeriods >= first
    ? `A day can have at most ${first - 1} periods, because after-college periods start at Period ${first}. Remove them first to add more.`
    : null;
}
