import type { Firestore } from "firebase-admin/firestore";
import { loadTimingLookup, periodInterval, formatInterval } from "@/lib/timetable/facultyOverlap";
import { DEFAULT_TIMETABLE_RULES, type TimetableRules } from "@/types";
import { college, type Offering } from "./server";
import type { ProgrammePeriod } from "./rules";

const MAX_PERIODS = 12;

/** The week a class can be placed in: the college's working days and the offering department's period timings. */
export async function buildPeriodGrid(db: Firestore, collegeId: string, o: Offering) {
  const [{ lookup }, rulesSnap] = await Promise.all([
    loadTimingLookup(db, collegeId, [{ courseId: o.courseId, year: o.year }]),
    college(db, collegeId).collection("settings").doc("timetableRules").get(),
  ]);
  const rules: TimetableRules = { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules> | undefined) };
  const periods: { periodNumber: number; startTime: string; endTime: string }[] = [];
  const after = lookup(o.courseId, o.year)?.afterPeriods ?? [];
  for (const p of [...Array.from({ length: MAX_PERIODS }, (_, n) => n + 1), ...after.map((a) => a.period).filter((n) => n > MAX_PERIODS)]) {
    const i = periodInterval(lookup(o.courseId, o.year), p);
    if (!i) continue;
    const [startTime, endTime] = formatInterval(i).split("-");
    periods.push({ periodNumber: p, startTime, endTime });
  }
  const days: string[] = [...rules.workingDays];
  const cells: ProgrammePeriod[] = days.flatMap((day) => periods.map((p) => ({ day, ...p })));
  return { days, periods, cells };
}
