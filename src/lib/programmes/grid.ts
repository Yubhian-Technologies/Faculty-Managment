import type { Firestore } from "firebase-admin/firestore";
import { loadTimingLookup, periodInterval, formatInterval } from "@/lib/timetable/facultyOverlap";
import { DEFAULT_TIMETABLE_RULES, type TimetableRules } from "@/types";
import { college, type Offering } from "./server";
import type { ProgrammePeriod } from "./rules";
import { afterPeriodsOf } from "@/lib/timetable/afterCollege";

const MAX_PERIODS = 12;

/**
 * The week a class can be placed in: the college's working days and the offering department's period timings, with the
 * after-college periods of the class's own semester (lib/timetable/afterCollege.ts afterPeriodsOf).
 */
export async function buildPeriodGrid(db: Firestore, collegeId: string, o: Offering, semester?: number | null) {
  const [{ lookup }, rulesSnap] = await Promise.all([
    loadTimingLookup(db, collegeId, [{ courseId: o.courseId, year: o.year }]),
    college(db, collegeId).collection("settings").doc("timetableRules").get(),
  ]);
  const rules: TimetableRules = { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules> | undefined) };
  const periods: { periodNumber: number; startTime: string; endTime: string }[] = [];
  const at = semester != null ? { semester } : undefined;
  const after = afterPeriodsOf(lookup(o.courseId, o.year), at);
  for (const p of [...Array.from({ length: MAX_PERIODS }, (_, n) => n + 1), ...after.map((a) => a.period).filter((n) => n > MAX_PERIODS)]) {
    const i = periodInterval(lookup(o.courseId, o.year), p, at);
    if (!i) continue;
    const [startTime, endTime] = formatInterval(i).split("-");
    periods.push({ periodNumber: p, startTime, endTime });
  }
  const days: string[] = [...rules.workingDays];
  const cells: ProgrammePeriod[] = days.flatMap((day) => periods.map((p) => ({ day, ...p })));
  return { days, periods, cells };
}
