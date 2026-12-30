import { describe, expect, it } from "vitest";
import { cohortTargetSections, sameProgramme, studentTargetSections } from "./placement";
import type { SectionRow, StudentRow } from "./types";

// Course documents c1 and c2 are copies of the same programme; m1 is another.
const catalog = new Map([["c1", "btech"], ["c2", "btech"], ["m1", "mtech"]]);
const section = (id: string, courseId: string, name = id) => ({ id, name, courseId, department: "ECE", year: 2 }) as unknown as SectionRow;
const ids = (list: SectionRow[]) => list.map((s) => s.id);
const student = (extra: object = {}) => ({ department: "ECE", year: 2, section: "", courseId: "c1", ...extra }) as unknown as StudentRow;

describe("where a student may be placed", () => {
  it("treats copies of one programme as the same course", () => {
    expect(sameProgramme(catalog, "c1", "c2")).toBe(true);
    expect(sameProgramme(catalog, "c1", "m1")).toBe(false);
    expect(sameProgramme(catalog, undefined, "c1")).toBe(false);
  });
  it("keeps every section of the programme, narrowing only when programmes differ", () => {
    const same = [section("B", "c2"), section("A", "c1")];
    expect(ids(studentTargetSections(student(), same, catalog))).toEqual(["A", "B"]);
    expect(ids(studentTargetSections(student(), [...same, section("P", "m1")], catalog))).toEqual(["A", "B"]);
  });
  it("leaves out the section the student is in", () => {
    expect(ids(studentTargetSections(student({ section: "A" }), [section("A", "c1"), section("B", "c1")], catalog))).toEqual(["B"]);
  });
  it("offers a cohort the sections of its year and course", () => {
    const all = [section("B", "c1"), section("P", "m1")];
    expect(ids(cohortTargetSections(all, { dept: "ECE", branch: "", year: "2", courseId: "m1" }, catalog))).toEqual(["P"]);
    expect(ids(cohortTargetSections(all, { dept: "ECE", branch: "", year: "3", courseId: "m1" }, catalog))).toEqual([]);
  });
});
