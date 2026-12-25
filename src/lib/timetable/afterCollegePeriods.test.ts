import { describe, expect, it } from "vitest";
import {
  displayPeriodNumber,
  afterCollegeLabel, afterCollegeTime, changedAfterCollegeNumbers, cleanAfterCollegePeriods, isAfterCollegePeriod, readStoredAfterCollegePeriods,
} from "./afterCollegePeriods";

describe("after-college period numbers", () => {
  it("101 and up are after-college; a regular period never is", () => {
    expect(isAfterCollegePeriod(101)).toBe(true);
    expect(isAfterCollegePeriod("102")).toBe(true);
    expect(isAfterCollegePeriod(8)).toBe(false);
    expect(isAfterCollegePeriod(12)).toBe(false);
    expect(isAfterCollegePeriod(undefined)).toBe(false);
    expect(afterCollegeLabel(101)).toBe("After-College 1");
    expect(afterCollegeLabel(103)).toBe("After-College 3");
  });
});

describe("cleanAfterCollegePeriods", () => {
  it("numbers the list 101, 102 in the order given", () => {
    const r = cleanAfterCollegePeriods([{ startTime: "16:00", endTime: "16:50" }, { startTime: "16:50", endTime: "17:40" }], "15:50");
    expect(r).toEqual({ ok: true, periods: [{ period: 101, startTime: "16:00", endTime: "16:50" }, { period: 102, startTime: "16:50", endTime: "17:40" }] });
  });
  it("accepts an empty list (no after-college periods)", () => {
    expect(cleanAfterCollegePeriods([], "15:50")).toEqual({ ok: true, periods: [] });
  });
  it("refuses a period that starts before the shortest college day ends", () => {
    const r = cleanAfterCollegePeriods([{ startTime: "15:30", endTime: "16:20" }], "15:50");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("15:50");
  });
  it("with no college end time known, any start is allowed", () => {
    expect(cleanAfterCollegePeriods([{ startTime: "08:00", endTime: "08:50" }], null).ok).toBe(true);
  });
  it("refuses bad times, a period ending before it starts, overlap, out-of-order and more than three", () => {
    expect(cleanAfterCollegePeriods([{ startTime: "4pm", endTime: "17:00" }], null).ok).toBe(false);
    expect(cleanAfterCollegePeriods([{ startTime: "17:00", endTime: "16:00" }], null).ok).toBe(false);
    expect(cleanAfterCollegePeriods([{ startTime: "16:00", endTime: "17:00" }, { startTime: "16:30", endTime: "17:30" }], null).ok).toBe(false);
    expect(cleanAfterCollegePeriods([{ startTime: "17:00", endTime: "18:00" }, { startTime: "16:00", endTime: "16:50" }], null).ok).toBe(false);
    const four = Array.from({ length: 4 }, (_, i) => ({ startTime: `${16 + i}:00`, endTime: `${16 + i}:50` }));
    expect(cleanAfterCollegePeriods(four, null).ok).toBe(false);
    expect(cleanAfterCollegePeriods("nope", null).ok).toBe(false);
  });
  it("uses the wording rules: Unable to ... and no filler", () => {
    const r = cleanAfterCollegePeriods([{ startTime: "17:00", endTime: "16:00" }], null);
    expect(!r.ok && r.error.startsWith("Unable to save the periods.")).toBe(true);
  });
});

describe("stored periods and changes", () => {
  it("reads only well-formed stored periods, in order", () => {
    const out = readStoredAfterCollegePeriods([
      { period: 102, startTime: "17:00", endTime: "17:50" }, { period: 101, startTime: "16:00", endTime: "16:50" },
      { period: 5, startTime: "10:00", endTime: "10:50" }, { period: 103, startTime: "x", endTime: "18:00" }, { period: 104, startTime: "18:00", endTime: "17:00" },
    ]);
    expect(out.map((p) => p.period)).toEqual([101, 102]);
    expect(readStoredAfterCollegePeriods(undefined)).toEqual([]);
  });
  it("time text and changed numbers", () => {
    const a = [{ period: 101, startTime: "16:00", endTime: "16:50" }, { period: 102, startTime: "17:00", endTime: "17:50" }];
    expect(afterCollegeTime(a, 101)).toBe("16:00-16:50");
    expect(afterCollegeTime(a, 103)).toBeNull();
    expect(changedAfterCollegeNumbers(a, a)).toEqual([]);
    expect(changedAfterCollegeNumbers(a, [a[0]])).toEqual([102]);
    expect(changedAfterCollegeNumbers(a, [{ ...a[0], endTime: "16:40" }, a[1]])).toEqual([101]);
  });
});

describe("displayPeriodNumber", () => {
  it("shows an after-college period right after the last regular one", () => {
    expect(displayPeriodNumber(101, 5)).toBe(6);
    expect(displayPeriodNumber(102, 5)).toBe(7);
    expect(displayPeriodNumber(3, 5)).toBe(3);
  });
});
