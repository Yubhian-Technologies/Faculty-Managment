import { describe, expect, it } from "vitest";
import { isProgramme, isProgrammeClassId, programmeClassId, programmeKindOf } from "./rules";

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
