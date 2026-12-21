import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { findSubstituteConflicts } from "./availability";
import { buildPeriodCoverage, validatePeriodSubstitutions } from "./periodCoverage";

// An elective taught to several sections in one period is one class: one substitute is asked for, and the pick is
// saved against every section's own slot.

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const slot = (sectionId: string, periodNumber: number, subjectId: string) =>
  ({ facultyId: "fA", assignmentId: `a_${sectionId}_${subjectId}`, day: "TUE", periodNumber, sectionId, subjectId, subjectName: subjectId, courseId: "co1", year: 3 });
const make = () => new FakeFirestore({
  [`${C}/timetableSlots/slotA`]: slot("secA", 3, "OE"),
  [`${C}/timetableSlots/slotB`]: slot("secB", 3, "OE"),
  [`${C}/timetableSlots/slotC`]: slot("secC", 3, "OE"),
  [`${C}/timetableSlots/slotLater`]: slot("secA", 5, "OE"),
  [`${C}/subjects/OE`]: { type: "THEORY" },
  [`${C}/sections/secA`]: { name: "A" },
  [`${C}/sections/secB`]: { name: "B" },
  [`${C}/sections/secC`]: { name: "C" },
  [`${C}/facultyMembers/fG`]: { legalName: "Gopal", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
  [`${C}/teachingAssignments/aG`]: { facultyId: "fG", sectionId: "secA", subjectName: "AI and ML", subjectType: "THEORY" },
}) as unknown as FirebaseFirestore.Firestore;

describe("substitute for a subject taught to several sections in one period", () => {
  it("asks once for the combined period and separately for a single-section one", async () => {
    const coverage = await buildPeriodCoverage(make(), "c1", "fA", "ME", DATE, DATE, new Set());
    expect(coverage.map((p) => [p.periodNumber, p.classSlots?.length ?? 1])).toEqual([[3, 3], [5, 1]]);
    expect(coverage[0].sectionName?.split(", ").sort()).toEqual(["A", "B", "C"]);
    // The combined class is taken as the absent faculty's: no "teaches <subject> here".
    expect(coverage[0].candidates.map((c) => c.ownSubject ?? null)).toEqual([null]);
  });

  it("saves the one pick against every section's slot", async () => {
    const db = make();
    const coverage = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    const result = await validatePeriodSubstitutions({
      db, collegeId: "c1", facultyMemberId: "fA", department: "ME", fromDate: DATE, toDate: DATE, holidayDates: new Set(), mode: "FULL",
      submitted: coverage.map((p) => ({ date: p.date, timetableSlotId: p.timetableSlotId, substituteFacultyId: "fG" })),
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.resolved.map((r) => [r.timetableSlotId, r.sectionName, r.substituteFacultyId]).sort()).toEqual([
      ["slotA", "A", "fG"], ["slotB", "B", "fG"], ["slotC", "C", "fG"], ["slotLater", "A", "fG"],
    ]);
  });

  it("still requires every class to have a pick", async () => {
    const db = make();
    const [first] = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    const result = await validatePeriodSubstitutions({
      db, collegeId: "c1", facultyMemberId: "fA", department: "ME", fromDate: DATE, toDate: DATE, holidayDates: new Set(), mode: "FULL",
      submitted: [{ date: first.date, timetableSlotId: first.timetableSlotId, substituteFacultyId: "fG" }],
    });
    expect(result.ok).toBe(false);
  });
});

describe("findSubstituteConflicts", () => {
  const pick = (subjectId: string, sectionId: string) => ({ substituteFacultyId: "fG", date: "2026-10-06", periodNumber: 3, subjectId, sectionId });
  it("allows one person for the same subject in several sections", () => {
    expect(findSubstituteConflicts([pick("OE", "secA"), pick("OE", "secB"), pick("OE", "secC")])).toEqual([]);
  });
  it("refuses two different subjects in one period", () => {
    expect(findSubstituteConflicts([pick("OE", "secA"), pick("DBMS", "secB")])).toHaveLength(1);
  });
  it("refuses two classes of one section in one period", () => {
    expect(findSubstituteConflicts([pick("OE", "secA"), pick("OE", "secA")])).toHaveLength(1);
  });
});
