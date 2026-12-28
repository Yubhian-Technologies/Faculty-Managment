// After-college periods: periods held after the college day, used by Honors / Minor / special classes.
// The College Office sets the times once for the college (the default) and may give a year of study its own list.
// Both are saved in settings/afterCollegePeriods ({ periods, byYear }) and the list each course-year follows is copied
// onto its courseYearTimings document as `afterPeriods`, so each place that reads a timing knows the clock times with
// no extra read. They are NOT part of `periods` / `numberOfPeriods`: day grids and period counts don't change, only a
// lookup by period number finds them.
//
// Numbers CONTINUE each course-year's own day: a day of 8 periods has its first after-college period as Period 9, a day
// of 7 periods as Period 8. A period keeps the number it has (classes are placed by it).
//
// A SEMESTER may have hours of its own (a year of study's, or chosen departments' of that year): saved as
// `bySemester` / `byCourseYearSemester` and copied onto the course-year as `afterPeriodsBySemester` {semester: list}.
// `afterPeriods` stays the list of every semester with none of its own. Read the list in force through
// `afterPeriodsOf` (the current semester's, by date, or a given semester's), never `timing.afterPeriods` directly.
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { istDateKey } from "@/lib/attendance/istTime";
import type { CourseYearTiming, PeriodTiming } from "@/types";

export const MAX_AFTER_PERIODS = 4;
/**
 * An earlier build (never on main) numbered after-college periods 101, 102 ... Such a number is never kept: the period is
 * numbered after the day like any other (scripts/fix-programme-period-101.mjs moves classes placed under it).
 */
export const LEGACY_AFTER_FIRST = 101;

/** The clock times of one after-college period (its number is worked out per course-year). */
export type AfterTime = { startTime: string; endTime: string };

/** What settings/afterCollegePeriods holds. Older documents also carry period numbers in `periods`; only the times are used. */
export interface AfterCollegeSettings {
  periods?: AfterTime[];
  byYear?: Record<string, AfterTime[]>;
  /** One department course-year with hours of its own, keyed by `courseYearKey`. */
  byCourseYear?: Record<string, AfterTime[]>;
  /** One semester of a year of study with hours of its own, keyed by `yearSemesterKey`. */
  bySemester?: Record<string, AfterTime[]>;
  /** One semester of one department course-year with hours of its own, keyed by `courseYearSemesterKey`. */
  byCourseYearSemester?: Record<string, AfterTime[]>;
}

/** The key of one department course-year in `byCourseYear` (`${courseId}_${year}`). */
export const courseYearKey = (courseId: string, year: number) => `${courseId}_${Number(year)}`;
/** The key of one semester of a year of study in `bySemester` (`${year}_s${semester}`). */
export const yearSemesterKey = (year: number, semester: number) => `${Number(year)}_s${Number(semester)}`;
/** The key of one semester of one department course-year in `byCourseYearSemester`. */
export const courseYearSemesterKey = (courseId: string, year: number, semester: number) => `${courseYearKey(courseId, year)}_s${Number(semester)}`;

/** The fields of a course-year timing the after-college list in force is worked out from. */
export type AfterTimingFields = Partial<Pick<CourseYearTiming, "afterPeriods" | "afterPeriodsBySemester" | "semesters">>;

/** A stored date in any form it reaches code in: a Firestore Timestamp, a Date, an ISO string, or a JSON-ed Timestamp. */
function dayKeyOf(v: unknown): string | null {
  if (!v) return null;
  const t = v as { toDate?: () => Date; seconds?: number; _seconds?: number };
  const d = typeof t.toDate === "function" ? t.toDate()
    : v instanceof Date ? v
    : typeof v === "string" ? new Date(v)
    : typeof t.seconds === "number" ? new Date(t.seconds * 1000)
    : typeof t._seconds === "number" ? new Date(t._seconds * 1000)
    : null;
  return d && !Number.isNaN(d.getTime()) ? istDateKey(d) : null;
}

/**
 * The semester a date falls in for a course-year: the one running (Semester Start .. Semester End), else the next one
 * to start, as lib/college/semester.ts resolveCurrentSemester judges it; null when it has none. Kept here (and taking
 * dates in any stored form) so browser code can call it on timings that came as JSON.
 */
export function afterSemesterOn(timing: AfterTimingFields, date: Date = new Date()): number | null {
  const today = istDateKey(date);
  let upcoming: { semester: number; start: string } | null = null;
  for (const s of timing.semesters ?? []) {
    const start = dayKeyOf(s.startDate);
    const end = dayKeyOf(s.endDate);
    if (!start) continue;
    if (end && start <= today && today <= end) return s.semester;
    if (start > today && (!upcoming || start < upcoming.start)) upcoming = { semester: s.semester, start };
  }
  return upcoming?.semester ?? null;
}

/**
 * The after-college periods in force for a course-year: a semester's own list when it has one, else the list every
 * semester follows. `at` = the date to judge the semester on (default now), or the semester itself.
 */
export function afterPeriodsOf(timing: AfterTimingFields | null | undefined, at?: Date | { semester: number | null | undefined }): PeriodTiming[] {
  if (!timing) return [];
  const own = timing.afterPeriodsBySemester;
  if (own && Object.keys(own).length) {
    const semester = at && !(at instanceof Date) ? at.semester : afterSemesterOn(timing, at instanceof Date ? at : new Date());
    const list = semester != null ? own[String(semester)] : undefined;
    if (list) return list;
  }
  return timing.afterPeriods ?? [];
}

/** Every after-college period a course-year has in any semester (for the checks on period numbers). */
export function allAfterPeriods(timing: AfterTimingFields | null | undefined): PeriodTiming[] {
  if (!timing) return [];
  return [...(timing.afterPeriods ?? []), ...Object.values(timing.afterPeriodsBySemester ?? {}).flat()];
}

/** Every period of a course-year that has a clock time: the day's own, then the after-college ones in force. */
export function periodsOfTiming(
  timing: Pick<CourseYearTiming, "periods" | "collegeStartTime" | "numberOfPeriods" | "periodDurationMinutes" | "lunchBreak" | "shortBreaks" | "afterPeriods"> & AfterTimingFields,
  at?: Date | { semester: number | null | undefined },
): PeriodTiming[] {
  const day = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  const after = afterPeriodsOf(timing, at);
  return after.length ? [...day, ...after] : day;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const sortedTimes = (list: AfterTime[]) => [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));

/**
 * The list a course-year follows: its own, else its year of study's, else the college's. With a semester, that
 * semester's own list comes first (the department's, then the year's).
 */
export function timesForYear(settings: AfterCollegeSettings | undefined, year: number, courseId?: string, semester?: number | null): AfterTime[] {
  const ofSemester = semester != null
    ? (courseId ? settings?.byCourseYearSemester?.[courseYearSemesterKey(courseId, year, semester)] : undefined) ?? settings?.bySemester?.[yearSemesterKey(year, semester)]
    : undefined;
  const own = ofSemester ?? (courseId ? settings?.byCourseYear?.[courseYearKey(courseId, year)] : undefined) ?? settings?.byYear?.[String(year)];
  const list = own ?? settings?.periods ?? [];
  return sortedTimes(list.map((p) => ({ startTime: p.startTime, endTime: p.endTime })));
}

/** The semesters of a course-year that have hours of their own (its department's or its year's). */
export function semestersWithOwnTimes(settings: AfterCollegeSettings | undefined, year: number, courseId: string): number[] {
  const out = new Set<number>();
  const yearPrefix = `${Number(year)}_s`;
  for (const k of Object.keys(settings?.bySemester ?? {})) if (k.startsWith(yearPrefix)) out.add(Number(k.slice(yearPrefix.length)));
  const ownPrefix = `${courseYearKey(courseId, year)}_s`;
  for (const k of Object.keys(settings?.byCourseYearSemester ?? {})) if (k.startsWith(ownPrefix)) out.add(Number(k.slice(ownPrefix.length)));
  return [...out].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
}

/**
 * Both after-college lists a course-year stores, numbered after its own day: `afterPeriods` (every semester without
 * hours of its own) and `afterPeriodsBySemester` (each semester with). A period keeps the number it has.
 */
export function afterPeriodsFor(
  settings: AfterCollegeSettings | undefined, year: number, courseId: string,
  timing: Pick<CourseYearTiming, "numberOfPeriods" | "periods"> & AfterTimingFields,
): { afterPeriods: PeriodTiming[]; afterPeriodsBySemester: Record<string, PeriodTiming[]> } {
  const afterPeriods = numberAfterPeriods(timesForYear(settings, year, courseId), timing);
  const afterPeriodsBySemester: Record<string, PeriodTiming[]> = {};
  for (const semester of semestersWithOwnTimes(settings, year, courseId)) {
    afterPeriodsBySemester[String(semester)] = numberAfterPeriods(timesForYear(settings, year, courseId, semester), {
      numberOfPeriods: timing.numberOfPeriods, periods: timing.periods,
      afterPeriods: timing.afterPeriodsBySemester?.[String(semester)] ?? timing.afterPeriods,
    });
  }
  return { afterPeriods, afterPeriodsBySemester };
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
    const period = kept !== undefined && kept > previous && kept < LEGACY_AFTER_FIRST ? kept : previous + 1;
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
