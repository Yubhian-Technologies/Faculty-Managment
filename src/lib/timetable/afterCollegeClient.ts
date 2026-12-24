import type { PeriodTiming, TimetableSlot } from "@/types";
import { isAfterCollegePeriod, type AfterCollegePeriod } from "./afterCollegePeriods";

// Browser side of the after-college periods for a FACULTY timetable grid (HOD > Teaching, panel teaching, the individual
// timetable sheets): the regular periods 1..max, then one extra column per after-college period the person actually has
// (labelled "After-College 1"), with the time of that year's list. A regular timetable never gets these columns.

export type AfterCollegeByYear = Record<number, AfterCollegePeriod[]>;

/** Every year's list ({} when it cannot be read, so the regular grid is never held up). */
export async function fetchAfterCollegeByYear(): Promise<AfterCollegeByYear> {
  try {
    const res = await fetch("/api/college/settings/after-college-periods?all=1");
    if (!res.ok) return {};
    const j = (await res.json()) as { byYear?: Record<string, AfterCollegePeriod[]> };
    const out: AfterCollegeByYear = {};
    for (const [y, list] of Object.entries(j.byYear ?? {})) out[Number(y)] = list;
    return out;
  } catch {
    return {};
  }
}

/** Columns of a faculty grid: 1..regularMax, then each after-college period some slot uses, in order. */
export function facultyGridPeriods(regularMax: number, slots: Pick<TimetableSlot, "periodNumber">[]): number[] {
  const regular = Array.from({ length: regularMax }, (_, i) => i + 1);
  const after = [...new Set(slots.map((s) => s.periodNumber).filter((n) => isAfterCollegePeriod(n)))].sort((a, b) => a - b);
  return [...regular, ...after];
}

/** The time of an after-college period for a slot's year, in the shape a regular period's timing has. */
export function afterTimingFor(byYear: AfterCollegeByYear, year: number | undefined, period: number): PeriodTiming | undefined {
  if (!year || !isAfterCollegePeriod(period)) return undefined;
  const p = (byYear[Number(year)] ?? []).find((x) => x.period === period);
  return p ? { period: p.period, startTime: p.startTime, endTime: p.endTime } : undefined;
}
