import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage } from "./periodCoverage";

// The substitute picker: a candidate who teaches the section is "teaches <subject> here" only for a theory period.
// In a lab period they take the applicant's lab, so no own subject may be shown (lib/leave/substituteTeaching.ts).

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const slot = (periodNumber: number, subjectId: string, subjectName: string) =>
  ({ facultyId: "fA", assignmentId: `a_${subjectId}`, day: "TUE", periodNumber, sectionId: "sec1", subjectId, subjectName, courseId: "co1", year: 3 });

describe("substitute picker", () => {
  it("offers no own subject for a lab period, and still does for a theory one", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotT`]: slot(1, "subT", "Thermodynamics"),
      [`${C}/timetableSlots/slotH`]: slot(6, "subH", "Heat Transfer Lab"),
      [`${C}/subjects/subT`]: { type: "THEORY" },
      [`${C}/subjects/subH`]: { type: "PRACTICAL" },
      [`${C}/sections/sec1`]: { name: "A" },
      [`${C}/facultyMembers/fG`]: { legalName: "Gopal", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/teachingAssignments/aG`]: { facultyId: "fG", sectionId: "sec1", subjectName: "AI and ML", subjectType: "THEORY" },
    }) as unknown as FirebaseFirestore.Firestore;
    const coverage = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    expect(coverage.map((p) => [p.periodNumber, p.isLab ?? false, p.candidates.map((c) => c.ownSubject ?? null)])).toEqual([
      [1, false, ["AI and ML"]],
      [6, true, [null]],
    ]);
  });
});

describe("substitute picker tiers", () => {
  it("puts the section's own teachers first (tier 1), then the requester's department (2), then other departments (3)", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotT`]: slot(1, "subT", "Thermodynamics"),
      [`${C}/subjects/subT`]: { type: "THEORY" },
      [`${C}/sections/sec1`]: { name: "A" },
      [`${C}/facultyMembers/fSec`]: { legalName: "Section Teacher", department: "CE", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/facultyMembers/fDept`]: { legalName: "Same Dept", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/facultyMembers/fOther`]: { legalName: "Other Dept", department: "EEE", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/teachingAssignments/aSec`]: { facultyId: "fSec", sectionId: "sec1", subjectName: "Maths", subjectType: "THEORY" },
    }) as unknown as FirebaseFirestore.Firestore;
    const [p] = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    expect(Object.fromEntries(p.candidates.map((c) => [c.facultyId, c.tier]))).toEqual({ fSec: 1, fDept: 2, fOther: 3 });
    expect(p.candidates.map((c) => c.facultyId)).toEqual(["fSec", "fDept", "fOther"]);
  });
  it("a lab period's section teacher is tier 1 even though they have no own subject there", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotH`]: slot(6, "subH", "Heat Transfer Lab"),
      [`${C}/subjects/subH`]: { type: "PRACTICAL" },
      [`${C}/sections/sec1`]: { name: "A" },
      [`${C}/facultyMembers/fSec`]: { legalName: "Section Teacher", department: "CE", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/teachingAssignments/aSec`]: { facultyId: "fSec", sectionId: "sec1", subjectName: "Maths", subjectType: "THEORY" },
    }) as unknown as FirebaseFirestore.Firestore;
    const [p] = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    expect(p.candidates[0]).toMatchObject({ facultyId: "fSec", tier: 1 });
    expect(p.candidates[0].ownSubject).toBeUndefined();
  });
});
