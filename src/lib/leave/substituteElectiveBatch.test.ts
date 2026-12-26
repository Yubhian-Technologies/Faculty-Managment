import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { findSubstituteConflicts } from "./availability";
import { buildPeriodCoverage, validatePeriodSubstitutions } from "./periodCoverage";
import { substituteDay } from "./substituteTeaching";

// One elective batch with students of two sections (CSE-C + CSE-D) is stored as one slot per section. It is one
// physical class: one substitute is asked for, passes the save and accept checks, and marks both sections.

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const slot = (sectionId: string) => ({
  facultyId: "fA", assignmentId: `elective_g1_${sectionId}`, day: "TUE", periodNumber: 4, sectionId, subjectId: "SPM", subjectName: "SPM",
  courseId: "co1", year: 3, electiveGroupId: "g1", electiveBatch: "Batch-3 SPM",
});

describe("substitute for an elective batch spread over two sections", () => {
  it("takes one pick and gives the substitute both sections' periods, attendance only", async () => {
    const fake = new FakeFirestore({
      [`${C}/timetableSlots/slotC`]: slot("secC"),
      [`${C}/timetableSlots/slotD`]: slot("secD"),
      [`${C}/subjects/SPM`]: { type: "THEORY" },
      [`${C}/subjects/DBMS`]: { type: "THEORY" },
      [`${C}/sections/secC`]: { name: "CSE-C" },
      [`${C}/sections/secD`]: { name: "CSE-D" },
      [`${C}/facultyMembers/fG`]: { legalName: "Gopal", department: "CSE", status: "ACTIVE", designation: "Assistant Professor" },
      // The substitute teaches one of the two sections: still the elective, not their own subject in half the class.
      [`${C}/teachingAssignments/aG`]: { facultyId: "fG", sectionId: "secC", subjectId: "DBMS", subjectName: "DBMS" },
    });
    const db = fake as unknown as FirebaseFirestore.Firestore;

    const coverage = await buildPeriodCoverage(db, "c1", "fA", "CSE", DATE, DATE, new Set());
    expect(coverage).toHaveLength(1);
    expect(coverage[0].classSlots).toHaveLength(2);

    const saved = await validatePeriodSubstitutions({
      db, collegeId: "c1", facultyMemberId: "fA", department: "CSE", fromDate: DATE, toDate: DATE, holidayDates: new Set(), mode: "FULL",
      submitted: [{ date: coverage[0].date, timetableSlotId: coverage[0].timetableSlotId, substituteFacultyId: "fG" }],
    });
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.resolved.map((r) => r.timetableSlotId).sort()).toEqual(["slotC", "slotD"]);
    expect(findSubstituteConflicts(saved.resolved)).toEqual([]);

    await db.doc(`${C}/leaveRequests/l1`).set({ uid: "uA", employeeName: "Asha", status: "APPROVED", toDate: DATE, periodSubstitutions: saved.resolved });
    const day = await substituteDay(db, "c1", "fG", coverage[0].date, { fresh: true });
    expect(day.ownSubject).toEqual([]);
    expect(day.attendanceOnly.map((s) => s.sectionId).sort()).toEqual(["secC", "secD"]);
  });
});
