import { describe, expect, it } from "vitest";
import { afterPeriodsFor, afterPeriodsOf, afterSemesterOn, allAfterPeriods, periodsOfTiming, semestersWithOwnTimes, timesForYear } from "./afterCollege";
import { buildTimetableColumns } from "./gridModel";
import type { CourseYearTiming } from "@/types";

const t = (startTime: string, endTime: string) => ({ startTime, endTime });
// Semester dates as they reach code: a Firestore-like Timestamp on the server, an ISO string or JSON-ed Timestamp in the browser.
const ts = (iso: string) => ({ toDate: () => new Date(`${iso}T00:00:00Z`) });
const semesters = [
  { semester: 1, startDate: ts("2026-07-01"), endDate: ts("2026-11-30") },
  { semester: 2, startDate: "2026-12-15T00:00:00.000Z", endDate: { _seconds: Date.parse("2027-04-30T00:00:00Z") / 1000 } },
];
const timing = {
  collegeStartTime: "09:00", numberOfPeriods: 8, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [],
  semesters,
  afterPeriods: [{ period: 9, startTime: "16:10", endTime: "17:00" }],
  afterPeriodsBySemester: { "2": [{ period: 9, startTime: "16:30", endTime: "17:20" }] },
} as unknown as CourseYearTiming;
const on = (iso: string) => new Date(`${iso}T06:00:00Z`);

describe("after-college hours per semester", () => {
  it("finds the semester of a date from dates in any stored form, the next one in a gap", () => {
    expect(afterSemesterOn(timing, on("2026-08-10"))).toBe(1);
    expect(afterSemesterOn(timing, on("2027-01-10"))).toBe(2);
    expect(afterSemesterOn(timing, on("2026-12-05"))).toBe(2); // between the two: the next to start
    expect(afterSemesterOn(timing, on("2027-06-01"))).toBeNull();
  });

  it("uses a semester's own list in that semester and the common list otherwise", () => {
    expect(afterPeriodsOf(timing, on("2027-01-10"))[0].startTime).toBe("16:30");
    expect(afterPeriodsOf(timing, on("2026-08-10"))[0].startTime).toBe("16:10");
    expect(afterPeriodsOf(timing, { semester: 2 })[0].startTime).toBe("16:30");
    expect(afterPeriodsOf(timing, { semester: 1 })[0].startTime).toBe("16:10");
    expect(afterPeriodsOf({ afterPeriods: timing.afterPeriods }, on("2027-01-10"))[0].startTime).toBe("16:10");
    expect(afterPeriodsOf(null)).toEqual([]);
    expect(periodsOfTiming(timing, { semester: 2 }).at(-1)).toMatchObject({ period: 9, startTime: "16:30" });
    const cols = buildTimetableColumns(timing, { show: [9] });
    expect(cols.some((c) => c.kind === "period" && c.periodNumber === 9)).toBe(true);
  });

  it("lists every period number of every semester for the number checks", () => {
    expect(allAfterPeriods(timing).map((p) => p.period)).toEqual([9, 9]);
  });

  it("resolves a semester's list: department semester, year semester, department, year, college", () => {
    const settings = {
      periods: [t("15:30", "16:20")],
      byYear: { "1": [t("16:00", "16:50")] },
      byCourseYear: { c2_1: [t("16:05", "16:55")] },
      bySemester: { "1_s2": [t("16:30", "17:20")] },
      byCourseYearSemester: { c3_1_s2: [t("17:00", "17:50")] },
    };
    expect(timesForYear(settings, 1, "c1", 2)).toEqual([t("16:30", "17:20")]);
    expect(timesForYear(settings, 1, "c3", 2)).toEqual([t("17:00", "17:50")]);
    expect(timesForYear(settings, 1, "c2", 2)).toEqual([t("16:30", "17:20")]); // the year's semester list beats the department's all-semester list
    expect(timesForYear(settings, 1, "c2", 1)).toEqual([t("16:05", "16:55")]);
    expect(timesForYear(settings, 1, "c1", 1)).toEqual([t("16:00", "16:50")]);
    expect(timesForYear(settings, 2, "c1", 3)).toEqual([t("15:30", "16:20")]);
    expect(semestersWithOwnTimes(settings, 1, "c3")).toEqual([2]);
    expect(semestersWithOwnTimes(settings, 2, "c3")).toEqual([]);
  });

  it("stores the common list and each semester's own, numbered after the day, keeping numbers", () => {
    const settings = { periods: [t("16:10", "17:00")], bySemester: { "1_s2": [t("16:30", "17:20"), t("17:20", "18:10")] } };
    const out = afterPeriodsFor(settings, 1, "c1", { numberOfPeriods: 8, afterPeriods: [{ period: 9, startTime: "16:10", endTime: "17:00" }] });
    expect(out.afterPeriods).toEqual([{ period: 9, startTime: "16:10", endTime: "17:00" }]);
    expect(out.afterPeriodsBySemester).toEqual({ "2": [{ period: 9, startTime: "16:30", endTime: "17:20" }, { period: 10, startTime: "17:20", endTime: "18:10" }] });
    expect(afterPeriodsFor({ periods: [t("16:10", "17:00")] }, 1, "c1", { numberOfPeriods: 8 }).afterPeriodsBySemester).toEqual({});
  });
});

describe("legacy after-college numbers (101+)", () => {
  it("never keeps a 101-style number: it is numbered after the day again", async () => {
    const { numberAfterPeriods } = await import("./afterCollege");
    expect(numberAfterPeriods([t("17:10", "17:55")], { numberOfPeriods: 4, afterPeriods: [{ period: 101, startTime: "17:10", endTime: "17:55" }] }).map((p) => p.period)).toEqual([5]);
    expect(numberAfterPeriods([t("17:10", "17:55")], { numberOfPeriods: 4, afterPeriods: [{ period: 8, startTime: "17:10", endTime: "17:55" }] }).map((p) => p.period)).toEqual([8]);
  });
});
