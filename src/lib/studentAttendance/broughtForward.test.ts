import { describe, expect, it } from "vitest";
import { bfSubjectRows, bfTotal, mergeBfTallies, rangeCovers, withBfTotals, type BfRecord } from "./broughtForward";

const rec: BfRecord = {
  id: "s1__2026-08-31__2026-11-18", studentId: "s1", sectionId: "sec", sectionName: "CE-A", department: "CE", year: 1,
  from: "2026-08-31", to: "2026-11-18", held: 70, attended: 60, importId: "x", importedAt: "", importedByName: "", source: "",
  rows: [
    { subjectId: "chem", key: "chem", name: "Chemistry", code: "CHE", held: 50, attended: 45 },
    { subjectId: null, key: "bf:LIBRARY", name: "LIBRARY", code: "LIBRARY", held: 20, attended: 15 },
  ],
};

describe("attendance brought forward", () => {
  it("counts only when the figure's dates cover the whole period", () => {
    expect(rangeCovers({}, rec)).toBe(true);
    expect(rangeCovers({ from: "2026-08-17", to: "2026-12-09" }, rec)).toBe(true);
    expect(rangeCovers({ from: "2026-09-01", to: "2026-12-09" }, rec)).toBe(false);
    expect(rangeCovers({ from: "2026-08-17", to: "2026-11-01" }, rec)).toBe(false);
    expect(rangeCovers({ year: 2026, month: 9 }, rec)).toBe(false);
  });
  it("adds to the matching subject; an unmatched one stands as its own row", () => {
    const t = mergeBfTallies(new Map([["chem", { held: 10, attended: 9 }]]), [rec], {});
    expect(t.get("chem")).toEqual({ held: 60, attended: 54 });
    expect(t.get("bf:LIBRARY")).toEqual({ held: 20, attended: 15 });
    expect(bfSubjectRows([rec], { from: "2026-10-01" })).toEqual([]);
  });
  it("adds to student totals and recomputes the %", () => {
    expect(bfTotal([rec], {})).toEqual({ held: 70, attended: 60 });
    expect(withBfTotals({ held: 30, attended: 30, pct: 100 }, [rec], {})).toEqual({ held: 100, attended: 90, pct: 90 });
    expect(withBfTotals({ held: 30, attended: 30, pct: 100 }, [rec], { from: "2026-11-19" })).toEqual({ held: 30, attended: 30, pct: 100 });
  });
});
