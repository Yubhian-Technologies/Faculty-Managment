import { describe, expect, it } from "vitest";
import { cascadeFilters } from "./cascade";
import { classLevels, midPlanLevels, type ClassLike } from "./classLevels";

const classes: ClassLike[] = [
  { id: "1", department: "CSE", courseName: "B.Tech", year: 2, name: "A", batch: "2025-29" },
  { id: "2", department: "CSE", courseName: "B.Tech", year: 1, name: "B" },
  { id: "3", department: "AIDS", courseName: "B.Tech", year: 1, name: "A" },
];

describe("cascadeFilters", () => {
  it("waits for a choice, and a level with one option chooses itself", () => {
    const f = cascadeFilters(classes, classLevels, {});
    expect(f.selected.department).toBeUndefined();
    expect(f.options.year).toEqual([]);
    const aids = cascadeFilters(classes, classLevels, { department: "AIDS" });
    expect(aids.item?.id).toBe("3");
  });

  it("offers only what the levels above hold, and names a section with its batch", () => {
    const f = cascadeFilters(classes, classLevels, { department: "CSE", year: "2" });
    expect(f.options.year.map((o) => o.label)).toEqual(["I Year", "II Year"]);
    expect(f.options.section).toEqual([{ value: "1", label: "A (2025-29)" }]);
  });

  it("can start on the first of every level", () => {
    expect(cascadeFilters(classes, classLevels, {}, true).item?.id).toBe("3");
  });

  it("drops a choice the levels above no longer offer", () => {
    expect(cascadeFilters(classes, classLevels, { department: "AIDS", year: "2" }).selected.year).toBe("1");
  });

  it("narrows nothing for an optional filter left on All", () => {
    const optional = classLevels.map((l) => ({ ...l, all: `All ${l.label}s` }));
    expect(cascadeFilters(classes, optional, {}).matches).toHaveLength(3);
    expect(cascadeFilters(classes, optional, { year: "1" }).matches.map((c) => c.id)).toEqual(["2", "3"]);
  });

  it("separates the Mid timetables of a course by year, semester and Mid", () => {
    const plan = (id: string, semester: number, midNumber: number) => ({ id, courseKey: "bt", courseName: "B.Tech", year: 1, semester, midNumber });
    const f = cascadeFilters([plan("a", 1, 1), plan("b", 1, 2), plan("c", 2, 1)], midPlanLevels, { semester: "1" });
    expect(f.options.mid.map((o) => o.label)).toEqual(["Mid-1", "Mid-2"]);
    expect(f.item).toBeUndefined();
  });
});
