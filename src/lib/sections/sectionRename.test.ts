import { describe, expect, it } from "vitest";
import { renamedPermissionPatch, renamedSectionCopy, renamedSectionList, totalRecords } from "@/lib/sections/sectionRename";

describe("renamedSectionCopy", () => {
  it("renames the name and its shared-year form", () => {
    expect(renamedSectionCopy("CSE-A", "CSE-A", "CSE-AI-A")).toBe("CSE-AI-A");
    expect(renamedSectionCopy("BSM-CSE-A", "CSE-A", "CSE-AI-A")).toBe("BSM-CSE-AI-A");
  });
  it("treats a case-only change as a rename (stored copies match exactly)", () => {
    expect(renamedSectionCopy("cse-a", "cse-a", "CSE-A")).toBe("CSE-A");
  });
  it("leaves other names, empty values and a no-op", () => {
    expect(renamedSectionCopy("CSE-B", "CSE-A", "X")).toBeNull();
    expect(renamedSectionCopy("XCSE-A", "CSE-A", "X")).toBeNull();
    expect(renamedSectionCopy(undefined, "CSE-A", "X")).toBeNull();
    expect(renamedSectionCopy(42, "CSE-A", "X")).toBeNull();
    expect(renamedSectionCopy("CSE-A", "CSE-A", "CSE-A")).toBeNull();
    // Already renamed (a retry): nothing to do.
    expect(renamedSectionCopy("X", "CSE-A", "X")).toBeNull();
  });
});

describe("renamedSectionList", () => {
  const plans = new Map([["s1", { from: "A", to: "B" }]]);
  it("renames only the entries of the planned section", () => {
    const list = [
      { sectionId: "s1", sectionName: "A", periodNumber: 1 },
      { sectionId: "s2", sectionName: "A", periodNumber: 2 },
      { sectionId: "s1", sectionName: "Z", periodNumber: 3 },
    ];
    expect(renamedSectionList(list, plans)).toEqual([
      { sectionId: "s1", sectionName: "B", periodNumber: 1 },
      { sectionId: "s2", sectionName: "A", periodNumber: 2 },
      { sectionId: "s1", sectionName: "Z", periodNumber: 3 },
    ]);
  });
  it("returns null when nothing changes or the value is not a list", () => {
    expect(renamedSectionList([{ sectionId: "s2", sectionName: "A" }], plans)).toBeNull();
    expect(renamedSectionList(undefined, plans)).toBeNull();
    expect(renamedSectionList([null, "x"], plans)).toBeNull();
  });
});

describe("renamedPermissionPatch", () => {
  const match = { from: "A", to: "B", year: 2, department: "CSE", studentIds: new Set(["st1", "shared1"]) };
  it("renames the section's students and rebuilds the section keys", () => {
    const patch = renamedPermissionPatch({
      students: [
        { id: "st1", department: "CSE", section: "A", year: 2 },
        { id: "shared1", department: "BASIC SCIENCE", section: "A", year: 2 },   // shared first year: found by id
        { id: "other", department: "ECE", section: "A", year: 2 },               // another department's "A": kept
      ],
      sectionKeys: ["A|2"],
    }, match);
    expect(patch).toEqual({
      "payload.students": [
        { id: "st1", department: "CSE", section: "B", year: 2 },
        { id: "shared1", department: "BASIC SCIENCE", section: "B", year: 2 },
        { id: "other", department: "ECE", section: "A", year: 2 },
      ],
      "payload.sectionKeys": ["B|2", "A|2"],
    });
  });
  it("leaves another year's section of the same name", () => {
    expect(renamedPermissionPatch({ students: [{ id: "st1", department: "CSE", section: "A", year: 3 }], sectionKeys: ["A|3"] }, match)).toBeNull();
  });
  it("adds no section keys to a request that never had them", () => {
    expect(renamedPermissionPatch({ students: [{ id: "st1", department: "CSE", section: "A", year: 2 }] }, match))
      .toEqual({ "payload.students": [{ id: "st1", department: "CSE", section: "B", year: 2 }] });
  });
  it("is a no-op on a request already renamed (retry)", () => {
    expect(renamedPermissionPatch({ students: [{ id: "st1", department: "CSE", section: "B", year: 2 }], sectionKeys: ["B|2"] }, match)).toBeNull();
    expect(renamedPermissionPatch(undefined, match)).toBeNull();
  });
});

describe("totalRecords", () => {
  it("adds up every collection", () => {
    expect(totalRecords({ students: 3, studentsBySection: {}, records: { studentAttendance: 10, ceaMarks: 2 }, legacyAssignmentsAmbiguous: 0 })).toBe(12);
  });
});
