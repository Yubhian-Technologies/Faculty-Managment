import { describe, expect, it } from "vitest";
import { checkPeriodTimings } from "./periodTimingCheck";

const timing = {
  collegeStartTime: "08:50",
  collegeEndTime: "16:20",
  lunchBreak: { afterPeriod: 2, durationMinutes: 90 },
  shortBreaks: [],
};
const period = (startTime: string, endTime: string) => ({ startTime, endTime });

describe("checkPeriodTimings", () => {
  it("reports a gap shorter than the break after that period", () => {
    const { errors, breaks } = checkPeriodTimings(
      [period("10:50", "11:40"), period("11:40", "12:30"), period("13:50", "14:40")],
      timing,
    );
    expect(errors).toEqual([null, null, null]);
    expect(breaks).toEqual([{ label: "Lunch Break", afterIndex: 1, requiredMinutes: 90, gapMinutes: 80 }]);
  });

  it("flags blank, reversed, outside-day and overlapping periods", () => {
    const { errors } = checkPeriodTimings(
      [period("08:00", "09:00"), period("08:30", "09:30"), period("", "10:00"), period("11:00", "10:00"), period("16:00", "17:00")],
      timing,
    );
    expect(errors).toEqual([
      "College day starts at 8:50 AM.",
      "College day starts at 8:50 AM.",
      "Enter the start and end time.",
      "End time must be after start time.",
      "College day ends at 4:20 PM.",
    ]);
    expect(checkPeriodTimings([period("09:00", "10:00"), period("09:30", "10:30")], timing).errors[1]).toBe("Overlaps Period 1.");
  });
});
