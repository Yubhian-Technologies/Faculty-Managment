import { describe, expect, it } from "vitest";
import { classFilters } from "./reportFilters";
import type { MidReportClass } from "./sectionReportServer";

const klass = (department: string, sectionName: string, over: Partial<MidReportClass> = {}): MidReportClass => ({
  key: `c1|1|${department}|${sectionName}|${over.midNumber ?? 1}`, courseId: "c1", courseName: "B.Tech", year: 1, semester: 1,
  department, sectionName, midNumber: 1, frozen: 5, total: 5, ...over,
});

const classes = [klass("CSE", "CSE-B"), klass("CSE", "CSE-A"), klass("AIDS", "AIDS-A", { frozen: 3 }), klass("CSE", "CSE-A", { midNumber: 2 })];

describe("classFilters", () => {
  it("starts on the latest Mid and the first option of every level", () => {
    const f = classFilters(classes, {});
    expect(f.options.mid.map((o) => o.label)).toEqual(["Mid-2", "Mid-1"]);
    expect(f.classKey).toBe("c1|1|CSE|CSE-A|2");
  });

  it("offers only what the levels above hold, in name order", () => {
    const f = classFilters(classes, { mid: "1", department: "CSE" });
    expect(f.options.department.map((o) => o.value)).toEqual(["AIDS", "CSE"]);
    expect(f.options.section.map((o) => o.label)).toEqual(["CSE-A", "CSE-B"]);
  });

  it("says how many subjects are frozen, and drops a pick that is no longer offered", () => {
    const f = classFilters(classes, { mid: "1", department: "AIDS", section: "c1|1|CSE|CSE-B|1" });
    expect(f.options.section[0].label).toBe("AIDS-A (3 of 5 subjects frozen)");
    expect(f.classKey).toBe("c1|1|AIDS|AIDS-A|1");
  });

  it("has nothing to choose when there are no classes", () => {
    expect(classFilters([], {}).classKey).toBe("");
  });
});
