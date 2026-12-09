import { describe, expect, it } from "vitest";
import { batchPlanErrors, batchWarnings, busyFaculty, busyMemberSections } from "./groupSlotRules";

describe("batchPlanErrors", () => {
  it("accepts one faculty per distinct batch", () => {
    expect(batchPlanErrors([{ batch: "E1", facultyId: "x" }, { batch: "E2", facultyId: "y" }])).toEqual([]);
  });
  it("refuses duplicate batches, a missing faculty, and one faculty in two batches", () => {
    const errors = batchPlanErrors([{ batch: "E1", facultyId: "x" }, { batch: "E1", facultyId: "x" }, { batch: "E2", facultyId: "" }]);
    expect(errors).toContain("Batch E1 is listed twice.");
    expect(errors).toContain("Batch E2 needs a faculty.");
    expect(errors).toContain("The same faculty is given two batches.");
  });
  it("refuses an empty plan", () => {
    expect(batchPlanErrors([])).toEqual(["Add at least one batch."]);
  });
});

describe("batchWarnings", () => {
  it("is silent for even batches", () => {
    expect(batchWarnings({ E1: 45, E2: 45 }, 0)).toEqual([]);
  });
  it("warns, never moves, when batches are uneven", () => {
    const w = batchWarnings({ E1: 44, E2: 45 }, 0);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("E1 44, E2 45");
  });
  it("warns about students with no batch", () => {
    expect(batchWarnings({ E1: 45 }, 1)).toEqual(["1 student has no batch yet."]);
  });
});

describe("busyMemberSections / busyFaculty", () => {
  const busy = [
    { sectionId: "B", facultyId: "f1", day: "MON", periodNumber: 3 },
    { sectionId: "Z", facultyId: "f2", day: "MON", periodNumber: 3 },
    { sectionId: "C", facultyId: "f3", day: "TUE", periodNumber: 3 },
  ];
  it("reports only member sections busy at that day and period", () => {
    expect(busyMemberSections(["B", "C"], busy, "MON", 3)).toEqual(["B"]);
    expect(busyMemberSections(["B", "C"], busy, "TUE", 3)).toEqual(["C"]);
    expect(busyMemberSections(["B", "C"], busy, "MON", 4)).toEqual([]);
  });
  it("reports faculty already teaching at that time", () => {
    expect(busyFaculty(["f1", "f9"], busy, "MON", 3)).toEqual(["f1"]);
    expect(busyFaculty(["f1"], busy, "MON", 4)).toEqual([]);
  });
});
