import type { Firestore } from "firebase-admin/firestore";
import { loadTimingLookup, periodInterval, formatInterval } from "@/lib/timetable/facultyOverlap";
import { DEFAULT_TIMETABLE_RULES, type TimetableRules } from "@/types";
import { loadAfterCollegePeriods } from "@/lib/timetable/afterCollegePeriodsServer";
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
  for (let p = 1; p <= MAX_PERIODS; p++) {
    const i = periodInterval(lookup(o.courseId, o.year), p);
    if (!i) continue;
    const [startTime, endTime] = formatInterval(i).split("-");
    periods.push({ periodNumber: p, startTime, endTime });
  }
  // The College Office's after-college periods (Class Timings, this year's own list): only Honors / Minor classes ever sit in them.
  for (const a of await loadAfterCollegePeriods(db, collegeId, o.year)) periods.push({ periodNumber: a.period, startTime: a.startTime, endTime: a.endTime });
  const days: string[] = [...rules.workingDays];
  const cells: ProgrammePeriod[] = days.flatMap((day) => periods.map((p) => ({ day, ...p })));
  return { days, periods, cells };
}
