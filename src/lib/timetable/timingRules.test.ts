import { describe, expect, it } from "vitest";
import { breakError, dayShapeChanged, type DayShape } from "./timingRules";

const lunch = { afterPeriod: 4, durationMinutes: 40 };
const day: DayShape = { collegeStartTime: "09:00", collegeEndTime: "16:30", numberOfPeriods: 7, periodDurationMinutes: 50, lunchBreak: lunch, shortBreaks: [] };

describe("breakError", () => {
  it("accepts breaks between two periods, and no lunch", () => {
    expect(breakError(7, lunch, [{ afterPeriod: 2, durationMinutes: 10 }])).toBeNull();
    expect(breakError(7, { afterPeriod: 4, durationMinutes: 0 }, [])).toBeNull();
    expect(breakError(1, null, [])).toBeNull();
  });
  it("refuses a break outside the day", () => {
    expect(breakError(7, { afterPeriod: 12, durationMinutes: 40 })).toContain("from 1 to 6");
    expect(breakError(7, { afterPeriod: 7, durationMinutes: 40 })).toContain("from 1 to 6");
    expect(breakError(7, lunch, [{ afterPeriod: 0, durationMinutes: 10 }])).toContain("Short Break 1");
  });
  it("refuses two breaks after one period, and an empty short break", () => {
    expect(breakError(7, lunch, [{ afterPeriod: 4, durationMinutes: 10 }])).toContain("both after period 4");
    expect(breakError(7, lunch, [{ afterPeriod: 2, durationMinutes: 0 }])).toContain("1 minute or more");
  });
});

describe("dayShapeChanged", () => {
  it("ignores an unchanged day", () => {
    expect(dayShapeChanged(day, { ...day, lunchBreak: { durationMinutes: 40, afterPeriod: 4 } })).toBe(false);
  });
  it("notices hours, periods and breaks", () => {
    expect(dayShapeChanged(day, { ...day, collegeEndTime: "17:00" })).toBe(true);
    expect(dayShapeChanged(day, { ...day, numberOfPeriods: 8 })).toBe(true);
    expect(dayShapeChanged(day, { ...day, shortBreaks: [{ afterPeriod: 2, durationMinutes: 10 }] })).toBe(true);
  });
});
