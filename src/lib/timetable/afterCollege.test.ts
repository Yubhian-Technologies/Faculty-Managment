import { describe, expect, it } from "vitest";
import { cleanAfterTimes, dayPeriodClash, numberAfterPeriods, periodsOfTiming, timesForYear } from "./afterCollege";
import { periodInterval } from "./facultyOverlap";
import { buildTimetableColumns } from "./gridModel";
import type { CourseYearTiming } from "@/types";

const t = (startTime: string, endTime: string) => ({ startTime, endTime });
const timing = {
  collegeStartTime: "09:00", numberOfPeriods: 2, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [],
  afterPeriods: [{ period: 8, startTime: "15:30", endTime: "16:20" }],
} as unknown as CourseYearTiming;

describe("after-college periods", () => {
  it("continues the numbering of each course-year's own day", () => {
    const times = [t("16:20", "17:10"), t("15:30", "16:20")];
    expect(numberAfterPeriods(times, { numberOfPeriods: 8 }).map((p) => p.period)).toEqual([9, 10]);
    expect(numberAfterPeriods(times, { numberOfPeriods: 7 }).map((p) => p.period)).toEqual([8, 9]);
    expect(numberAfterPeriods(times, { numberOfPeriods: 7 })[0]).toMatchObject({ startTime: "15:30", endTime: "16:20" });
  });

  it("keeps the number a period already has, so placed classes stay", () => {
    const own = [{ period: 9, startTime: "15:30", endTime: "16:20" }, { period: 10, startTime: "16:20", endTime: "17:10" }];
    const moved = numberAfterPeriods([t("15:40", "16:30"), t("16:30", "17:20")], { numberOfPeriods: 8, afterPeriods: own });
    expect(moved.map((p) => p.period)).toEqual([9, 10]);
    const added = numberAfterPeriods([t("15:30", "16:20"), t("16:20", "17:10"), t("17:10", "18:00")], { numberOfPeriods: 8, afterPeriods: own });
    expect(added.map((p) => p.period)).toEqual([9, 10, 11]);
  });

  it("numbers again from the day when a kept number would sit inside it", () => {
    const own = [{ period: 8, startTime: "15:30", endTime: "16:20" }];
    expect(numberAfterPeriods([t("15:30", "16:20")], { numberOfPeriods: 8, afterPeriods: own }).map((p) => p.period)).toEqual([9]);
  });

  it("uses a year's own list, else the college's", () => {
    const settings = { periods: [t("15:30", "16:20")], byYear: { "2": [t("16:00", "16:50"), t("16:50", "17:40")] } };
    expect(timesForYear(settings, 1)).toEqual([t("15:30", "16:20")]);
    expect(timesForYear(settings, 2)).toHaveLength(2);
    expect(timesForYear(undefined, 1)).toEqual([]);
    const own = { ...settings, byCourseYear: { "c1_2": [t("17:00", "17:50")] } };
    expect(timesForYear(own, 2, "c1")).toEqual([t("17:00", "17:50")]);
    expect(timesForYear(own, 2, "c2")).toHaveLength(2); // another department follows the year
    expect(timesForYear(own, 1, "c1")).toEqual([t("15:30", "16:20")]);
  });

  it("refuses periods inside the college day, overlapping or backwards", () => {
    expect(cleanAfterTimes([t("15:00", "15:50")], "15:30").ok).toBe(false);
    expect(cleanAfterTimes([t("15:30", "16:20"), t("16:00", "16:50")], "15:30").ok).toBe(false);
    expect(cleanAfterTimes([t("16:20", "15:30")], "15:30").ok).toBe(false);
    expect(cleanAfterTimes([t("16:20", "17:10"), t("15:30", "16:20")], "15:30")).toEqual({ ok: true, times: [t("15:30", "16:20"), t("16:20", "17:10")] });
  });

  it("is found by number, and shown only where a view asks for it", () => {
    expect(periodsOfTiming(timing).map((p) => p.period)).toEqual([1, 2, 8]);
    expect(periodInterval(timing, 8)).toEqual({ start: 930, end: 980 });
    const numbers = (show?: number[]) => buildTimetableColumns(timing, { show }).flatMap((c) => (c.kind === "period" ? [c.periodNumber] : []));
    expect(numbers()).toEqual([1, 2]);
    expect(numbers([8])).toEqual([1, 2, 8]);
  });

  it("stops a day from growing into their numbers", () => {
    expect(dayPeriodClash(7, timing.afterPeriods)).toBeNull();
    expect(dayPeriodClash(8, timing.afterPeriods)).toContain("Period 8");
  });
});
