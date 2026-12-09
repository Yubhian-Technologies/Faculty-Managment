import { describe, expect, it } from "vitest";
import { electiveDisplaySlots, electiveFacultyView, memberSectionsLabel, narrowToFaculty, narrowToStudent, type ElectiveSlotDoc } from "./slotDisplay";

const section = { id: "secB", courseId: "c1", year: 3, department: "IT" };
const slot: ElectiveSlotDoc = {
  id: "g1__2026-27__s5__MON__P3", groupId: "g1", groupName: "Professional Elective", academicYear: "2026-27", semester: 5, day: "MON", periodNumber: 3,
  batches: [
    { batch: "GBT-1", facultyId: "f1", facultyName: "Rakesh", subjectId: "s1", subjectName: "Green Building Technologies", subjectCode: "GBT" },
    { batch: "GBT-2", facultyId: "f2", facultyName: "Rajesh", subjectId: "s1", subjectName: "Green Building Technologies", subjectCode: "GBT" },
    { batch: "PPK-1", facultyId: "f3", facultyName: "Kiran", subjectId: "s2", subjectName: "PPK", subjectCode: "PPK" },
  ],
};

describe("electiveDisplaySlots", () => {
  it("gives one entry per subject, with that subject's faculty joined", () => {
    const out = electiveDisplaySlots(section, [slot]);
    expect(out).toHaveLength(2);
    const gbt = out.find((s) => s.subjectId === "s1")!;
    expect(gbt.facultyName).toBe("Rakesh / Rajesh");
    expect(gbt.displayCode).toBe("GBT");
    expect(gbt.sectionId).toBe("secB");
    expect(gbt.day).toBe("MON");
    expect(gbt.periodNumber).toBe(3);
  });
  it("returns nothing when the section has no group period", () => {
    expect(electiveDisplaySlots(section, [])).toEqual([]);
  });
});

describe("narrowToStudent", () => {
  it("keeps only the student's own subject and batch", () => {
    const out = narrowToStudent([slot], [{ groupId: "g1", subjectId: "s1", electiveBatch: "GBT-2" }]);
    expect(out).toHaveLength(1);
    expect(out[0].batches.map((b) => b.facultyName)).toEqual(["Rajesh"]);
  });
  it("keeps every batch of the subject when the student has no batch yet", () => {
    const out = narrowToStudent([slot], [{ groupId: "g1", subjectId: "s1" }]);
    expect(out[0].batches.map((b) => b.batch)).toEqual(["GBT-1", "GBT-2"]);
  });
  it("hides the period from a student not enrolled in the group", () => {
    expect(narrowToStudent([slot], [{ groupId: "other", subjectId: "s1" }])).toEqual([]);
    expect(narrowToStudent([slot], [])).toEqual([]);
  });
});

describe("memberSectionsLabel / electiveFacultyView", () => {
  const withSections: ElectiveSlotDoc = {
    ...slot,
    memberSections: [
      { id: "secB", department: "IT", name: "B", courseId: "c1", year: 3 },
      { id: "secC", department: "IT", name: "C", courseId: "c1", year: 3 },
    ],
  };
  it("labels sections grouped by department", () => {
    expect(memberSectionsLabel(withSections.memberSections!)).toBe("IT B + C");
  });
  it("builds a display slot and a matching display assignment for the faculty's own batch", () => {
    const mine = narrowToFaculty([withSections], "f1");
    const view = electiveFacultyView(mine);
    expect(view.slots).toHaveLength(1);
    expect(view.assignments).toHaveLength(1);
    expect(view.slots[0].assignmentId).toBe(view.assignments[0].id);
    expect(view.assignments[0].sectionName).toBe("IT B + C");
    expect(view.slots[0].courseId).toBe("c1");
    expect(view.slots[0].periodNumber).toBe(3);
  });
});

describe("narrowToFaculty", () => {
  it("keeps only the faculty's own batches", () => {
    const out = narrowToFaculty([slot], "f3");
    expect(out).toHaveLength(1);
    expect(out[0].batches.map((b) => b.batch)).toEqual(["PPK-1"]);
  });
  it("hides the period from a faculty member with no batch in it", () => {
    expect(narrowToFaculty([slot], "nobody")).toEqual([]);
  });
});
