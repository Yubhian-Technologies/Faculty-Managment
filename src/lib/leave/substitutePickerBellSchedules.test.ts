import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage } from "./periodCoverage";

// Every course-year keeps its own bell schedule, so "period 5" is a different time in each. The substitute picker
// must judge "already teaching then" by clock time (as Work Adjustments / Swap does), not by period number.
// VWU, 21/12/2026: Dr. Dileep's 2nd-year IT-B OS class is period 5 = 13:00-13:50; Mr. Raghu Chandra's 1st-year EEE lab
// is also "period 5" but starts at 13:50 - he is free for the 13:00 class, yet was missing from the picker.

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const slot = (facultyId: string, periodNumber: number, sectionId: string, courseId: string, year: number, subjectId: string) =>
  ({ facultyId, assignmentId: `a_${facultyId}_${periodNumber}`, day: "TUE", periodNumber, sectionId, subjectId, subjectName: subjectId, courseId, year });

const base = {
  // 2nd year: starts 08:00, 10 min break after P2, 90 min lunch after P4 -> P5 = 13:00-13:50, P6 = 13:50-14:40.
  [`${C}/courseYearTimings/co2_year2`]: { courseId: "co2", year: 2, collegeStartTime: "08:00", collegeEndTime: "15:30", periodDurationMinutes: 50, numberOfPeriods: 7, shortBreaks: [{ afterPeriod: 2, durationMinutes: 10 }], lunchBreak: { afterPeriod: 4, durationMinutes: 90 } },
  // 1st year: starts 08:50, 20 min break after P2, 80 min lunch after P4 -> P5 = 13:50-14:40.
  [`${C}/courseYearTimings/co1_year1`]: { courseId: "co1", year: 1, collegeStartTime: "08:50", collegeEndTime: "16:20", periodDurationMinutes: 50, numberOfPeriods: 7, shortBreaks: [{ afterPeriod: 2, durationMinutes: 20 }], lunchBreak: { afterPeriod: 4, durationMinutes: 80 } },
  [`${C}/timetableSlots/mine`]: slot("fA", 5, "secIT", "co2", 2, "OS"),
  [`${C}/subjects/OS`]: { type: "THEORY" },
  [`${C}/sections/secIT`]: { name: "IT-B" },
  [`${C}/facultyMembers/fR`]: { legalName: "Raghu", department: "IT", status: "ACTIVE", designation: "Assistant Professor" },
  [`${C}/facultyMembers/fS`]: { legalName: "Sita", department: "IT", status: "ACTIVE", designation: "Assistant Professor" },
};

const ids = async (extra: Record<string, unknown>) => {
  const db = new FakeFirestore({ ...base, ...extra }) as unknown as FirebaseFirestore.Firestore;
  const coverage = await buildPeriodCoverage(db, "c1", "fA", "IT", DATE, DATE, new Set());
  expect(coverage).toHaveLength(1);
  return coverage[0].candidates.map((c) => c.facultyId).sort();
};

describe("substitute picker across bell schedules", () => {
  it("offers a colleague whose 'period 5' is a 1st-year lab that starts when this class ends", async () => {
    expect(await ids({ [`${C}/timetableSlots/raghuLab`]: slot("fR", 5, "secEEE", "co1", 1, "PPS Lab") })).toEqual(["fR", "fS"]);
  });

  it("still hides a colleague whose class really overlaps in time (same period, same schedule)", async () => {
    expect(await ids({ [`${C}/timetableSlots/raghuSame`]: slot("fR", 5, "secOther", "co2", 2, "DBMS") })).toEqual(["fS"]);
  });

  it("offers a colleague whose 1st-year period 4 ended before this class", async () => {
    // 1st-year P4 = 11:40-12:30, well before 13:00.
    expect(await ids({ [`${C}/timetableSlots/raghuP4`]: slot("fR", 4, "secEEE", "co1", 1, "PPS") })).toEqual(["fR", "fS"]);
  });

  it("falls back to the period number when a slot's course-year has no timing", async () => {
    expect(await ids({ [`${C}/timetableSlots/raghuNoTiming`]: slot("fR", 5, "secX", "coX", 1, "X") })).toEqual(["fS"]);
  });
});
