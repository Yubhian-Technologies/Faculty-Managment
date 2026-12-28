// After-college periods: periods held after the college day, used by Honors / Minor / special classes.
// The College Office sets the times once for the college (the default) and may give a year of study its own list.
// Both are saved in settings/afterCollegePeriods ({ periods, byYear }) and the list each course-year follows is copied
// onto its courseYearTimings document as `afterPeriods`, so each place that reads a timing knows the clock times with
// no extra read. They are NOT part of `periods` / `numberOfPeriods`: day grids and period counts don't change, only a
// lookup by period number finds them.
//
// Numbers CONTINUE each course-year's own day: a day of 8 periods has its first after-college period as Period 9, a day
// of 7 periods as Period 8. A period keeps the number it has (classes are placed by it).
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import type { CourseYearTiming, PeriodTiming } from "@/types";

export const MAX_AFTER_PERIODS = 4;

/** The clock times of one after-college period (its number is worked out per course-year). */
export type AfterTime = { startTime: string; endTime: string };

/** What settings/afterCollegePeriods holds. Older documents also carry period numbers in `periods`; only the times are used. */
export interface AfterCollegeSettings {
  periods?: AfterTime[];
  byYear?: Record<string, AfterTime[]>;
  /** One department course-year with hours of its own, keyed by `courseYearKey`. */
  byCourseYear?: Record<string, AfterTime[]>;
}

/** The key of one department course-year in `byCourseYear` (`${courseId}_${year}`). */
export const courseYearKey = (courseId: string, year: number) => `${courseId}_${Number(year)}`;

/** Every period of a course-year that has a clock time: the day's own, then the after-college ones. */
export function periodsOfTiming(
  timing: Pick<CourseYearTiming, "periods" | "collegeStartTime" | "numberOfPeriods" | "periodDurationMinutes" | "lunchBreak" | "shortBreaks" | "afterPeriods">,
): PeriodTiming[] {
  const day = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  return timing.afterPeriods?.length ? [...day, ...timing.afterPeriods] : day;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const sortedTimes = (list: AfterTime[]) => [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));

/** The list a course-year follows: its own, else its year of study's, else the college's. */
export function timesForYear(settings: AfterCollegeSettings | undefined, year: number, courseId?: string): AfterTime[] {
  const own = (courseId ? settings?.byCourseYear?.[courseYearKey(courseId, year)] : undefined) ?? settings?.byYear?.[String(year)];
  const list = own ?? settings?.periods ?? [];
  return sortedTimes(list.map((p) => ({ startTime: p.startTime, endTime: p.endTime })));
}

/** The latest period number a course-year's day uses (its periods, or the count when it has no breakdown yet). */
export function dayLastPeriod(timing: Pick<CourseYearTiming, "numberOfPeriods" | "periods">): number {
  return Math.max(Number(timing.numberOfPeriods) || 0, ...(timing.periods ?? []).map((p) => p.period));
}

/**
 * Numbers a list of after-college times for ONE course-year. The first is the period after the day's last, the next one
 * after that. A period the course-year already has (matched in order) keeps its number while it is still above the day,
 * so classes already placed stay where they are.
 */
export function numberAfterPeriods(
  times: AfterTime[],
  timing: Pick<CourseYearTiming, "numberOfPeriods" | "periods" | "afterPeriods">,
): PeriodTiming[] {
  const own = [...(timing.afterPeriods ?? [])].sort((a, b) => a.period - b.period);
  const last = dayLastPeriod(timing);
  let previous = last;
  return sortedTimes(times).map((t, i) => {
    const kept = own[i]?.period;
    const period = kept !== undefined && kept > previous ? kept : previous + 1;
    previous = period;
    return { period, startTime: t.startTime, endTime: t.endTime };
  });
}

/** Checks the list the College Office saves for one scope: times in order, after the day ends, not overlapping. */
export function cleanAfterTimes(raw: unknown, latestEnd: string): { ok: true; times: AfterTime[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Enter the after-college periods." };
  if (raw.length > MAX_AFTER_PERIODS) return { ok: false, error: `Add at most ${MAX_AFTER_PERIODS} after-college periods.` };
  const rows = sortedTimes((raw as { startTime?: unknown; endTime?: unknown }[]).map((r) => ({ startTime: String(r?.startTime ?? ""), endTime: String(r?.endTime ?? "") })));
  const times: AfterTime[] = [];
  for (const r of rows) {
    if (!TIME_RE.test(r.startTime) || !TIME_RE.test(r.endTime) || r.endTime <= r.startTime) {
      return { ok: false, error: "Enter a Start Time and a later End Time for every period." };
    }
    if (latestEnd && r.startTime < latestEnd) {
      return { ok: false, error: `After-college periods start at or after ${latestEnd}, when the college day ends.` };
    }
    if (times.length && r.startTime < times[times.length - 1].endTime) return { ok: false, error: "After-college periods must not overlap." };
    times.push(r);
  }
  return { ok: true, times };
}

/** Why a course-year day of `numberOfPeriods` periods can't be saved: it would reuse an after-college period's number. */
export function dayPeriodClash(numberOfPeriods: number, after: PeriodTiming[] | undefined): string | null {
  const first = after?.length ? Math.min(...after.map((p) => p.period)) : null;
  return first != null && numberOfPeriods >= first
    ? `A day can have at most ${first - 1} periods, because after-college periods start at Period ${first}. Remove them first to add more.`
    : null;
}
