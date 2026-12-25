import { describe, expect, it } from "vitest";
import { cleanHolidayReason, countsAsExtraDay, dayOffOf } from "./holidayWork";

describe("dayOffOf", () => {
  it("a declared holiday is a day off", () => {
    expect(dayOffOf({ holidayName: "Diwali", sunday: false, workingSunday: false })).toEqual({ kind: "HOLIDAY", name: "Diwali" });
  });
  it("a holiday on a Sunday is named as the holiday", () => {
    expect(dayOffOf({ holidayName: "Diwali", sunday: true, workingSunday: false })?.kind).toBe("HOLIDAY");
  });
  it("a plain Sunday is a day off, a declared working Sunday is not", () => {
    expect(dayOffOf({ holidayName: null, sunday: true, workingSunday: false })).toEqual({ kind: "SUNDAY", name: "Sunday" });
    expect(dayOffOf({ holidayName: null, sunday: true, workingSunday: true })).toBeNull();
  });
  it("a working day is not off", () => {
    expect(dayOffOf({ holidayName: null, sunday: false, workingSunday: false })).toBeNull();
  });
});

describe("cleanHolidayReason", () => {
  it("accepts 3 to 300 characters, trimmed", () => {
    expect(cleanHolidayReason("  Lab work  ")).toBe("Lab work");
    expect(cleanHolidayReason("ab")).toBeNull();
    expect(cleanHolidayReason("x".repeat(301))).toBeNull();
    expect(cleanHolidayReason(undefined)).toBeNull();
  });
});

describe("countsAsExtraDay", () => {
  it("needs a holiday-work record with both check-in and check-out", () => {
    const hw = { reason: "Lab", kind: "HOLIDAY", name: "Diwali" };
    expect(countsAsExtraDay({ holidayWork: hw, checkIn: "10:00", checkOut: "16:00" })).toBe(true);
    expect(countsAsExtraDay({ holidayWork: hw, checkIn: "10:00", checkOut: null })).toBe(false);
    expect(countsAsExtraDay({ checkIn: "10:00", checkOut: "16:00" })).toBe(false);
  });
});
