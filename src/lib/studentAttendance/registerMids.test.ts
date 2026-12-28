import { describe, expect, it } from "vitest";
import { dayAfter, midRanges } from "./registerMids";

describe("Mid-wise register dates", () => {
  it("runs Mid 1 from the semester start to its last exam day, Mid 2 from the next day to its last exam day", () => {
    const r = midRanges(1, "2026-08-17", [
      { midNumber: 2, days: ["2027-01-05", "2027-01-04", "2027-01-08"] },
      { midNumber: 1, days: ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"] },
    ]);
    expect(r).toEqual([
      { semester: 1, midNumber: 1, from: "2026-08-17", to: "2026-11-19", examFrom: "2026-11-16", examTo: "2026-11-19" },
      { semester: 1, midNumber: 2, from: "2026-11-20", to: "2027-01-08", examFrom: "2027-01-04", examTo: "2027-01-08" },
    ]);
  });

  it("uses the plan's from / to when it has no exam days, and leaves out a Mid with no dates", () => {
    expect(midRanges(1, "2026-08-17", [{ midNumber: 1, days: [], from: "2026-11-10", to: "2026-11-14" }, { midNumber: 2 }]))
      .toEqual([{ semester: 1, midNumber: 1, from: "2026-08-17", to: "2026-11-14", examFrom: "2026-11-10", examTo: "2026-11-14" }]);
  });

  it("leaves out a Mid whose exams end before the sheet would start", () => {
    expect(midRanges(1, "2026-12-01", [{ midNumber: 1, days: ["2026-11-16"] }])).toEqual([]);
  });

  it("steps a day across months and years", () => {
    expect(dayAfter("2026-11-30")).toBe("2026-12-01");
    expect(dayAfter("2026-12-31")).toBe("2027-01-01");
  });
});
