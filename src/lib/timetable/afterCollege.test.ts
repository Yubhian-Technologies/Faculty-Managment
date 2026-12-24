import { describe, expect, it } from "vitest";
import { cleanAfterPeriods, dayPeriodClash, periodsOfTiming } from "./afterCollege";
import { periodInterval } from "./facultyOverlap";
import { buildTimetableColumns } from "./gridModel";
import type { CourseYearTiming } from "@/types";

const day = { maxPeriods: 7, latestEnd: "15:30" };
const slot = (startTime: string, endTime: string, period?: number) => ({ period, startTime, endTime });
const timing = {
  collegeStartTime: "09:00", numberOfPeriods: 2, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [],
  afterPeriods: [{ period: 8, startTime: "15:30", endTime: "16:20" }],
} as unknown as CourseYearTiming;

describe("after-college periods", () => {
  it("numbers new periods above every day and keeps the number of existing ones", () => {
    const first = cleanAfterPeriods([slot("16:20", "17:10"), slot("15:30", "16:20")], [], day);
    expect(first).toEqual({ ok: true, periods: [{ period: 8, startTime: "15:30", endTime: "16:20" }, { period: 9, startTime: "16:20", endTime: "17:10" }] });
    const moved = cleanAfterPeriods([slot("15:40", "16:30", 9)], [{ period: 8, startTime: "15:30", endTime: "16:20" }, { period: 9, startTime: "16:20", endTime: "17:10" }], day);
    expect(moved).toMatchObject({ ok: true, periods: [{ period: 9 }] });
  });

  it("refuses periods inside the college day, overlapping or backwards", () => {
    expect(cleanAfterPeriods([slot("15:00", "15:50")], [], day).ok).toBe(false);
    expect(cleanAfterPeriods([slot("15:30", "16:20"), slot("16:00", "16:50")], [], day).ok).toBe(false);
    expect(cleanAfterPeriods([slot("16:20", "15:30")], [], day).ok).toBe(false);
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
