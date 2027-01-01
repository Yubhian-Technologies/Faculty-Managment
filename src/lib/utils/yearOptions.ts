import { getISTParts } from "@/lib/attendance/istTime";

// The first year the monthly attendance / leave history pickers offer.
export const FIRST_RECORD_YEAR = 2024;

// Years for a Year picker: FIRST_RECORD_YEAR up to this year in India, so a new year
// appears on 1 January without a code change (the old fixed [2024, 2025, 2026] left
// 2027 out, and a page opened in 2027 showed an empty Year box).
export function recordYearOptions(now: Date = new Date()): number[] {
  const current = getISTParts(now).year;
  const years: number[] = [];
  for (let y = FIRST_RECORD_YEAR; y <= Math.max(current, FIRST_RECORD_YEAR); y++) years.push(y);
  return years;
}
