import { describe, expect, it } from "vitest";
import { applyAdjustments, virtualSlotFor, type LegInForce } from "./rules";

const leg = (giverLab: boolean): LegInForce => ({
  adjustmentId: "adj1", slotId: "s1", day: "SATURDAY", periodNumber: 2, department: "CE", courseId: "c", year: 2, sectionId: "sec", sectionName: "CE-A",
  fromFacultyId: "manikanta", fromFacultyName: "Manikanta", fromAssignmentId: "asgLab", fromSubjectId: "subLab", fromSubjectName: "Concrete Technology Lab",
  toFacultyId: "madhavi", toFacultyName: "Madhavi", toAssignmentId: "asgSA", toSubjectId: "subSA", toSubjectName: "Structural Analysis", giverLab,
}) as LegInForce;

describe("a lab handed over through Adjust a Class", () => {
  it("stays the giver's lab (assignment and subject), flagged attendance only", () => {
    const slot = virtualSlotFor(leg(true), "col");
    expect(slot).toMatchObject({ assignmentId: "asgLab", subjectId: "subLab", facultyId: "madhavi" });
    expect(slot.adjustedFrom?.lab).toBe(true);
  });
  it("any other period is still taught as the taker's own subject", () => {
    const slot = virtualSlotFor(leg(false), "col");
    expect(slot).toMatchObject({ assignmentId: "asgSA", subjectId: "subSA" });
    expect(slot.adjustedFrom?.lab).toBeUndefined();
  });
  it("the write gate finds the lab under the giver's assignment", () => {
    expect(applyAdjustments([], [leg(true)], "madhavi", "col", { onlyAssignmentId: "asgLab" })).toHaveLength(1);
    expect(applyAdjustments([], [leg(true)], "madhavi", "col", { onlyAssignmentId: "asgSA" })).toHaveLength(0);
  });
});
