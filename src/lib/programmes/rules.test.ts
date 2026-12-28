import { describe, expect, it } from "vitest";
import { isProgramme, isProgrammeClassId, programmeBranchBlock, programmeClassId, programmeKindOf } from "./rules";

describe("programmeKindOf", () => {
  it("reads Honors and Minor codes, numbered or not", () => {
    expect(programmeKindOf("HONORS")).toBe("HONORS");
    expect(programmeKindOf("Honours")).toBe("HONORS");
    expect(programmeKindOf("MINOR-II")).toBe("MINOR");
    expect(programmeKindOf("minor degree 1")).toBe("MINOR");
  });
  it("is null for everything else", () => {
    for (const c of ["PCC", "OEC", "PEC", "MC", "", undefined]) expect(programmeKindOf(c)).toBeNull();
  });
});

describe("class tags", () => {
  it("marks programme classes and slots", () => {
    expect(isProgrammeClassId(programmeClassId("s", "d"))).toBe(true);
    expect(isProgrammeClassId("abc")).toBe(false);
    expect(isProgramme({ programme: "MINOR" })).toBe(true);
    expect(isProgramme({})).toBe(false);
  });
});

describe("programmeBranchBlock", () => {
  it("Honors takes only the offering department's students; a Minor only other departments'", () => {
    expect(programmeBranchBlock("HONORS", "EEE", { department: "EEE" })).toBeNull();
    expect(programmeBranchBlock("HONORS", "EEE", { department: "CSE" })).toMatch(/Honors is for EEE/);
    expect(programmeBranchBlock("MINOR", "EEE", { department: "CSE" })).toBeNull();
    expect(programmeBranchBlock("MINOR", "EEE", { department: "EEE" })).toMatch(/other departments/);
    expect(programmeBranchBlock("MINOR", "EEE", { department: "EEE [POWER]", secondaryDepartment: "EEE" })).toMatch(/other departments/);
  });
});
