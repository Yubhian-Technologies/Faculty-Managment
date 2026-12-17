import { describe, expect, it } from "vitest";
import { electiveFacultyView, memberSectionsLabel, narrowToFaculty, type ElectiveSlotDoc } from "./slotDisplay";

const slot: ElectiveSlotDoc = {
  id: "g1__2026-27__s5__MON__P3", groupId: "g1", groupName: "Professional Elective", academicYear: "2026-27", semester: 5, day: "MON", periodNumber: 3,
  memberSections: [
    { id: "secB", department: "IT", name: "B", courseId: "c1", year: 3 },
    { id: "secC", department: "IT", name: "C", courseId: "c1", year: 3 },
  ],
  batches: [
    { batch: "GBT-1", facultyId: "f1", facultyName: "Rakesh", subjectId: "s1", subjectName: "Green Building Technologies", subjectCode: "GBT" },
    { batch: "GBT-2", facultyId: "f2", facultyName: "Rajesh", subjectId: "s1", subjectName: "Green Building Technologies", subjectCode: "GBT" },
    { batch: "PPK-1", facultyId: "f3", facultyName: "Kiran", subjectId: "s2", subjectName: "PPK", subjectCode: "PPK" },
  ],
};

describe("memberSectionsLabel / electiveFacultyView", () => {
  it("labels sections grouped by department", () => {
    expect(memberSectionsLabel(slot.memberSections!)).toBe("IT B + C");
  });
  it("builds a display slot and a matching display assignment for the faculty's own batch", () => {
    const view = electiveFacultyView(narrowToFaculty([slot], "f1"));
    expect(view.slots).toHaveLength(1);
    expect(view.assignments).toHaveLength(1);
    expect(view.slots[0].assignmentId).toBe(view.assignments[0].id);
    expect(view.assignments[0].sectionName).toBe("IT B + C");
    expect(view.slots[0].courseId).toBe("c1");
    expect(view.slots[0].periodNumber).toBe(3);
  });
});

describe("electiveFacultyView on the upcoming sheet", () => {
  it("carries the semester's Class-Work Start so the elective lands on that semester's sheet", () => {
    const upcoming = { ...slot, upcomingFrom: "2027-01-12" } as ElectiveSlotDoc;
    expect(electiveFacultyView(narrowToFaculty([upcoming], "f1")).slots[0]).toMatchObject({ upcomingFrom: "2027-01-12", semester: 5 });
  });
  it("adds nothing to a running semester's slot", () => {
    expect(electiveFacultyView(narrowToFaculty([slot], "f1")).slots[0]).not.toHaveProperty("upcomingFrom");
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
