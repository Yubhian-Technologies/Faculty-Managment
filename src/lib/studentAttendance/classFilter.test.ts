import { describe, expect, it } from "vitest";
import { classOptions, matchingClasses } from "./classFilter";

const s = (id: string, department: string, courseName: string, year: number, name: string) => ({ id, department, courseName, year, name });
const rows = [
  s("m2", "Mechanical", "B.Tech", 2, "ME-A"),
  s("m1", "Mechanical", "B.Tech", 1, "ME"),
  s("mt", "Mechanical", "M.Tech", 1, "ME-PG"),
  s("c1", "Civil", "B.Tech", 1, "CE"),
];
const ids = (list: { id: string }[]) => list.map((r) => r.id);

describe("class filter", () => {
  it("All everywhere keeps every class", () => {
    expect(ids(matchingClasses(rows, {}))).toEqual(["m2", "m1", "mt", "c1"]);
  });

  it("narrows by department, course, year and section together", () => {
    expect(ids(matchingClasses(rows, { department: "Mechanical" }))).toEqual(["m2", "m1", "mt"]);
    expect(ids(matchingClasses(rows, { department: "Mechanical", course: "b.tech", year: 1 }))).toEqual(["m1"]);
    expect(ids(matchingClasses(rows, { year: 1 }))).toEqual(["m1", "mt", "c1"]);
    expect(ids(matchingClasses(rows, { sectionId: "m2" }))).toEqual(["m2"]);
    expect(matchingClasses(rows, { department: "Civil", year: 2 })).toEqual([]);
  });

  it("offers only what the choices above allow, each course once", () => {
    const all = classOptions(rows, {});
    expect(all.courses).toEqual(["B.Tech", "M.Tech"]);
    expect(all.years).toEqual([1, 2]);
    const civil = classOptions(rows, { department: "Civil" });
    expect([civil.courses, civil.years, ids(civil.sections)]).toEqual([["B.Tech"], [1], ["c1"]]);
    expect(ids(classOptions(rows, { department: "Mechanical", course: "B.Tech", year: 2 }).sections)).toEqual(["m2"]);
    // Choosing a year does not shrink the Year list itself.
    expect(classOptions(rows, { year: 2 }).years).toEqual([1, 2]);
  });
});
