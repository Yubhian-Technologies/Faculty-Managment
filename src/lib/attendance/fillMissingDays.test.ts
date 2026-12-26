import { describe, expect, it } from "vitest";
import { fillMissingDays } from "./fillMissingDays";
import { istMidnightUTC } from "./istTime";

const ctx = { collegeId: "c", facultyId: "f", facultyName: "F", department: "CSE" };
const monthStart = istMidnightUTC(new Date("2026-12-01T06:00:00Z"));
const monthEnd = istMidnightUTC(new Date("2027-01-01T06:00:00Z"));
const registered = new Date("2026-11-01T06:00:00Z");
const now = new Date("2026-12-26T04:00:00Z");
const statusOn = (rows: { date: unknown; status: string }[], day: string) =>
  rows.find((r) => (r.date as Date).toISOString().slice(0, 10) === day || new Date((r.date as Date).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) === day)?.status;

describe("fillMissingDays - declared holidays", () => {
  it("shows a declared holiday with no record as Holiday, not Absent", () => {
    const rows = fillMissingDays([], monthStart, monthEnd, registered, ctx, now, undefined, new Set(["2026-12-25"]));
    expect(statusOn(rows, "2026-12-25")).toBe("HOLIDAY");
    expect(statusOn(rows, "2026-12-24")).toBe("ABSENT");
  });
  it("still marks it Absent when the day is not declared a holiday", () => {
    const rows = fillMissingDays([], monthStart, monthEnd, registered, ctx, now);
    expect(statusOn(rows, "2026-12-25")).toBe("ABSENT");
  });
});
