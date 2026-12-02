import { describe, expect, it } from "vitest";
import type { DraftSlot } from "@/types";
import { moveKey, reassignAllocation, reassignDraftSlots } from "./replaceFaculty";

const to = { facultyId: "new", facultyName: "New Person" };

describe("moveKey", () => {
  it("moves the old faculty's entry to the new faculty", () => {
    expect(moveKey({ old: "Batch 1", other: "Batch 2" }, "old", "new")).toEqual({ other: "Batch 2", new: "Batch 1" });
  });
  it("leaves the map alone when there is nothing to move, or the new faculty already has an entry", () => {
    const none = { other: "Batch 2" };
    expect(moveKey(none, "old", "new")).toBe(none);
    const both = { old: "Batch 1", new: "Batch 2" };
    expect(moveKey(both, "old", "new")).toBe(both);
    expect(moveKey(undefined, "old", "new")).toBeUndefined();
  });
});

describe("reassignDraftSlots", () => {
  const slot = (assignmentId: string, facultyId: string): DraftSlot => ({
    assignmentId, facultyId, facultyName: facultyId, subjectId: "s", subjectName: "S", subjectType: "THEORY", day: "MON", periodNumber: 1,
  });
  it("gives only this assignment's periods to the new faculty", () => {
    const out = reassignDraftSlots([slot("a1", "old"), slot("a2", "x")], "a1", to)!;
    expect(out.map((s) => [s.assignmentId, s.facultyId, s.facultyName])).toEqual([["a1", "new", "New Person"], ["a2", "x", "x"]]);
  });
  it("returns null when the draft has none of this assignment's periods", () => {
    expect(reassignDraftSlots([slot("a2", "x")], "a1", to)).toBeNull();
    expect(reassignDraftSlots(undefined, "a1", to)).toBeNull();
  });
});

describe("reassignAllocation", () => {
  it("changes only the allocation made for this assignment", () => {
    const out = reassignAllocation({
      allocations: [
        { facultyId: "old", facultyName: "Old", teachingAssignmentId: "a1", busyPeriods: [] },
        { facultyId: "y", facultyName: "Y", teachingAssignmentId: "a2", busyPeriods: [] },
      ],
    } as never, "a1", to);
    expect(out.map((a) => [a.teachingAssignmentId, a.facultyId, a.facultyName])).toEqual([["a1", "new", "New Person"], ["a2", "y", "Y"]]);
  });
  it("reads an older single-faculty request the same way", () => {
    const out = reassignAllocation({ allocatedFacultyId: "old", allocatedFacultyName: "Old", teachingAssignmentId: "a1" } as never, "a1", to);
    expect(out).toEqual([{ facultyId: "new", facultyName: "New Person", teachingAssignmentId: "a1", busyPeriods: [] }]);
  });
});
