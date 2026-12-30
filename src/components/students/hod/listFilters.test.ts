import { describe, expect, it } from "vitest";
import { appliedParams, matchesPickers, overviewQueryOf, type Applied } from "./listFilters";
import type { StudentRow } from "./types";

const applied: Applied = { view: "none", dept: "all", core: "all", course: "all", year: "all", search: "ram", rollFrom: "", rollTo: "", nonce: 0 };

describe("HOD student list filters", () => {
  it("sends only what was picked", () => {
    expect(appliedParams(null).toString()).toBe("");
    expect(appliedParams(applied).toString()).toBe("");
    expect(appliedParams({ ...applied, dept: "ECE", year: "2", mentor: "all", entry: "lateral" }).toString()).toBe("entry=lateral&department=ECE&year=2");
  });
  it("asks for an incoming department without the roster's pickers", () => {
    expect(appliedParams({ ...applied, view: "BS", dept: "ECE", rollFrom: "A1" }).toString()).toBe("rollFrom=A1&incoming=BS");
  });
  it("gives the overview the department roster's filters only", () => {
    expect(overviewQueryOf({ ...applied, dept: "ECE", year: "2", rollFrom: "A1" })).toBe("department=ECE&year=2");
    expect(overviewQueryOf({ ...applied, view: "BS", dept: "ECE" })).toBe("");
  });
  it("keeps a hidden or cross-listed student out of bulk actions", () => {
    const s = { department: "ECE", course: "B.Tech", year: 2, accessLevel: "primary" } as unknown as StudentRow;
    const all = { rollupNames: null, core: "all", course: "all", year: "all" };
    expect(matchesPickers(s, all)).toBe(true);
    expect(matchesPickers(s, { ...all, year: "3" })).toBe(false);
    expect(matchesPickers(s, { ...all, rollupNames: ["CSE"] })).toBe(false);
    expect(matchesPickers({ ...s, accessLevel: "secondary" } as StudentRow, all)).toBe(false);
  });
});
