import { describe, expect, it } from "vitest";
import { eventDates, eventPeriods } from "./eventCoverage";

const timings = [
  { period: 1, startTime: "09:00", endTime: "10:00" }, { period: 2, startTime: "10:00", endTime: "11:00" },
  { period: 3, startTime: "11:00", endTime: "12:00" }, { period: 4, startTime: "13:00", endTime: "14:00" },
];

describe("eventPeriods", () => {
  it("covers the periods that overlap the event time on a one-day event", () => {
    expect(eventPeriods(timings, "2026-12-28T10:30", "2026-12-28T11:30")).toEqual([{ date: "2026-12-28", periods: [2, 3] }]);
  });
  it("does not cover a period that only touches the window", () => {
    expect(eventPeriods(timings, "2026-12-28T10:00", "2026-12-28T11:00")).toEqual([{ date: "2026-12-28", periods: [2] }]);
  });
  it("covers from the start time on the first day, all day between, until the end time on the last", () => {
    expect(eventPeriods(timings, "2026-12-28T11:00", "2026-12-30T10:00")).toEqual([
      { date: "2026-12-28", periods: [3, 4] }, { date: "2026-12-29", periods: [1, 2, 3, 4] }, { date: "2026-12-30", periods: [1] },
    ]);
  });
  it("covers nothing outside the college hours", () => {
    expect(eventPeriods(timings, "2026-12-28T16:00", "2026-12-28T18:00")).toEqual([]);
  });
  it("lists the dates and caps a very long event", () => {
    expect(eventDates("2026-12-30T09:00", "2027-01-01T12:00")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(eventDates("2026-01-01T09:00", "2026-12-31T12:00")).toHaveLength(31);
  });
});
