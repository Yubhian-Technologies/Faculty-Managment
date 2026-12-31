import { describe, expect, it } from "vitest";
import { classWindow, commonWindow, spanOf } from "./calendarWindow";

const semesters = [{ from: "2026-07-20", to: "2026-12-12" }, { from: "2026-12-16", to: "2027-05-08" }];

describe("one class's window", () => {
  it("runs from the first semester's start to the last one's end, the gap between them included", () => {
    expect(classWindow(semesters, [], "2026-12-31")).toEqual({ from: "2026-07-20", to: "2027-05-08" });
  });
  it("is widened by the class's calendar rows that overlap the semesters (summer internship, vacation)", () => {
    expect(classWindow(semesters, [{ from: "2026-07-20", to: "2027-06-28" }], "2026-12-31")).toEqual({ from: "2026-07-20", to: "2027-06-28" });
  });
  it("is not widened by last year's or next year's calendar", () => {
    const other = [{ from: "2025-07-01", to: "2026-06-30" }, { from: "2027-07-01", to: "2028-06-30" }];
    expect(classWindow(semesters, other, "2026-12-31")).toEqual({ from: "2026-07-20", to: "2027-05-08" });
  });
  it("uses the calendar running today when there are no semester dates", () => {
    const calendar = { from: "2026-08-01", to: "2027-07-31" };
    expect(classWindow([], [calendar], "2026-12-31")).toEqual(calendar);
    expect(classWindow([], [{ from: "2025-01-01", to: "2025-12-31" }], "2026-12-31")).toBeNull();
  });
  it("is null when nothing is set up, so the caller can use the academic year", () => {
    expect(classWindow([], [], "2026-12-31")).toBeNull();
  });
});

describe("students of several classes", () => {
  it("allows only the dates every calendar has", () => {
    expect(commonWindow([{ from: "2026-07-20", to: "2027-05-08" }, { from: "2026-08-24", to: "2027-07-24" }])).toEqual({ from: "2026-08-24", to: "2027-05-08" });
  });
  it("gives from after to when they share no date, and null for no class at all", () => {
    const w = commonWindow([{ from: "2026-01-01", to: "2026-03-01" }, { from: "2026-06-01", to: "2026-09-01" }])!;
    expect(w.from > w.to).toBe(true);
    expect(commonWindow([])).toBeNull();
  });
});

describe("spanOf", () => {
  it("ignores the blank To date of a one-day calendar row", () => {
    expect(spanOf(["2026-07-20", "", "2026-07-24", "2026-07-10"])).toEqual({ from: "2026-07-10", to: "2026-07-24" });
    expect(spanOf(["", ""])).toBeNull();
  });
});
