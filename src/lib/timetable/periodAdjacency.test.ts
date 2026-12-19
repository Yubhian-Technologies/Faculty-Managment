import { describe, expect, it } from "vitest";
import { periodsTouch } from "./periodAdjacency";
import { blockEffectiveEndTimes } from "@/lib/attendance/periodAttendanceStatus";

describe("periodsTouch", () => {
  it("is true only when the first period ends exactly when the next starts", () => {
    expect(periodsTouch("11:50", "11:50")).toBe(true);
    expect(periodsTouch("12:40", "13:30")).toBe(false); // Lunch
    expect(periodsTouch("10:40", "11:00")).toBe(false); // Short Break
  });
  it("falls back to the period numbers alone when a time is unknown", () => {
    expect(periodsTouch("", "11:50")).toBe(true);
    expect(periodsTouch("11:50", undefined)).toBe(true);
  });
});

describe("blockEffectiveEndTimes across a break", () => {
  const p = (periodNumber: number, startTime: string, periodEndTime: string) => ({
    assignmentId: "ravi", sectionId: "cse-a", labBatch: null, periodNumber, startTime, periodEndTime, endTime: periodEndTime,
  });
  it("keeps P4 (ends 12:40) and P5 (13:30-14:20) apart: P4 is judged against 12:40, not 14:20", () => {
    expect(blockEffectiveEndTimes([p(4, "11:50", "12:40"), p(5, "13:30", "14:20")])).toEqual(["12:40", "14:20"]);
  });
  it("still joins back-to-back periods into one block (a 3-period lab)", () => {
    expect(blockEffectiveEndTimes([p(5, "13:30", "14:20"), p(6, "14:20", "15:10"), p(7, "15:10", "16:00")])).toEqual(["16:00", "16:00", "16:00"]);
  });
  it("without times it keeps the old rule (consecutive numbers join)", () => {
    const bare = (periodNumber: number, endTime: string) => ({ assignmentId: "a", periodNumber, endTime });
    expect(blockEffectiveEndTimes([bare(1, "10:00"), bare(2, "11:00")])).toEqual(["11:00", "11:00"]);
  });
});
