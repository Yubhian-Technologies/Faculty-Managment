// After-college periods: extra periods that come after the college day, used ONLY by Honors and Minor classes.
// The College Office sets them per year of study (Class Timings); a regular timetable never gets them. They are
// numbered 101, 102, 103, far above any regular period, so a regular period number can never be mistaken for one and
// nothing that counts `1..numberOfPeriods` ever sees them. Pure rules here; the stored list is in
// afterCollegePeriodsServer.ts.

export const AFTER_COLLEGE_FIRST = 101;
export const MAX_AFTER_COLLEGE_PERIODS = 3;

export interface AfterCollegePeriod { period: number; startTime: string; endTime: string }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** True for a period number that is an after-college period (101 and up). */
export const isAfterCollegePeriod = (n: unknown): boolean => Number.isInteger(Number(n)) && Number(n) >= AFTER_COLLEGE_FIRST;

/** "After-College 1" for period 101. */
export const afterCollegeLabel = (n: unknown): string => `After-College ${Number(n) - AFTER_COLLEGE_FIRST + 1}`;

/**
 * The number a STUDENT sees for a period: an after-college period (101, 102...) comes right after the last regular one,
 * so with 5 regular periods the first is shown as P6. Display only - stored slots keep 101+.
 */
export const displayPeriodNumber = (n: number, regularCount: number): number =>
  isAfterCollegePeriod(n) ? Math.max(0, Math.round(regularCount)) + (Number(n) - AFTER_COLLEGE_FIRST + 1) : n;

export const afterCollegePeriodOf = (list: readonly AfterCollegePeriod[], n: unknown): AfterCollegePeriod | null =>
  list.find((p) => p.period === Number(n)) ?? null;

/** "HH:MM-HH:MM" of an after-college period, the same text a period cell carries. */
export const afterCollegeTime = (list: readonly AfterCollegePeriod[], n: unknown): string | null => {
  const p = afterCollegePeriodOf(list, n);
  return p ? `${p.startTime}-${p.endTime}` : null;
};

/** What was stored, read defensively: only well-formed periods survive. */
export function readStoredAfterCollegePeriods(raw: unknown): AfterCollegePeriod[] {
  if (!Array.isArray(raw)) return [];
  const out: AfterCollegePeriod[] = [];
  for (const r of raw as { period?: unknown; startTime?: unknown; endTime?: unknown }[]) {
    const period = Number(r?.period);
    if (!Number.isInteger(period) || period < AFTER_COLLEGE_FIRST) continue;
    if (typeof r.startTime !== "string" || typeof r.endTime !== "string" || !TIME.test(r.startTime) || !TIME.test(r.endTime)) continue;
    if (toMin(r.endTime) <= toMin(r.startTime)) continue;
    out.push({ period, startTime: r.startTime, endTime: r.endTime });
  }
  return out.sort((a, b) => a.period - b.period);
}

export type CleanAfterCollege = { ok: true; periods: AfterCollegePeriod[] } | { ok: false; error: string };

/**
 * The College Office's list [{ startTime, endTime }] in order -> numbered periods 101, 102, ... Each must be a valid
 * time range, they must run in order without overlapping, and each must start no earlier than the end of the latest
 * college day (`earliestCollegeEnd`, the smallest College End Time of any course year; null when none is set).
 * The order IS the number, so a period is never renumbered by editing another.
 */
export function cleanAfterCollegePeriods(input: unknown, earliestCollegeEnd: string | null): CleanAfterCollege {
  if (!Array.isArray(input)) return { ok: false, error: "Unable to save the periods. Send a list of periods." };
  if (input.length > MAX_AFTER_COLLEGE_PERIODS) return { ok: false, error: `Unable to save the periods. Add at most ${MAX_AFTER_COLLEGE_PERIODS}.` };
  const out: AfterCollegePeriod[] = [];
  for (const [i, raw] of (input as { startTime?: unknown; endTime?: unknown }[]).entries()) {
    const name = afterCollegeLabel(AFTER_COLLEGE_FIRST + i);
    const startTime = typeof raw?.startTime === "string" ? raw.startTime.trim() : "";
    const endTime = typeof raw?.endTime === "string" ? raw.endTime.trim() : "";
    if (!TIME.test(startTime) || !TIME.test(endTime)) return { ok: false, error: `Unable to save the periods. Enter a start and end time for ${name}.` };
    if (toMin(endTime) <= toMin(startTime)) return { ok: false, error: `Unable to save the periods. ${name} must end after it starts.` };
    if (earliestCollegeEnd && toMin(startTime) < toMin(earliestCollegeEnd)) {
      return { ok: false, error: `Unable to save the periods. ${name} must start at ${earliestCollegeEnd} or later, when the shortest college day ends.` };
    }
    const prev = out[i - 1];
    if (prev && toMin(startTime) < toMin(prev.endTime)) {
      return { ok: false, error: `Unable to save the periods. ${name} must start at ${prev.endTime} or later, after ${afterCollegeLabel(prev.period)} ends.` };
    }
    out.push({ period: AFTER_COLLEGE_FIRST + i, startTime, endTime });
  }
  return { ok: true, periods: out };
}

/** The numbers whose times differ between two lists, or that one list has and the other lacks. */
export function changedAfterCollegeNumbers(before: readonly AfterCollegePeriod[], after: readonly AfterCollegePeriod[]): number[] {
  const nums = new Set([...before.map((p) => p.period), ...after.map((p) => p.period)]);
  return [...nums].filter((n) => afterCollegeTime(before, n) !== afterCollegeTime(after, n)).sort((a, b) => a - b);
}
