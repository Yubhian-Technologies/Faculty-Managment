import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage, invalidateSubstitutionCache, resolveSubstituteSlotsForDate } from "./periodCoverage";

// Every counsellor of a section (and both faculty of a shared lab) sit on the same section, day, period and subject.
// A substitution must still name the absent person's own slot, and the picker must not treat counselling as a
// shared class.

const C = "colleges/c1";
const slot = (facultyId: string, uid: string) =>
  ({ facultyId, assignmentId: `a_${facultyId}`, sectionId: "sec1", day: "TUE", periodNumber: 2, subjectId: "subC", subjectName: "Counselling", courseId: "co1", year: 3, counsellorUid: uid });
const leave = (timetableSlotId: string) => ({
  status: "APPROVED", uid: "uA", employeeName: "Asha", toDate: new Date("2026-10-06T00:00:00Z"),
  periodSubstitutions: [{ date: "2026-10-06", day: "TUE", periodNumber: 2, timetableSlotId, sectionId: "sec1", subjectId: "subC", subjectName: "Counselling", substituteFacultyId: "fS", substituteFacultyName: "S" }],
});
const resolved = async (docs: Record<string, Record<string, unknown>>) =>
  [...(await resolveSubstituteSlotsForDate(new FakeFirestore(docs) as unknown as FirebaseFirestore.Firestore, "c1", "fS", "2026-10-06", { fresh: true })).keys()];

describe("counselling substitution", () => {
  beforeEach(() => invalidateSubstitutionCache());

  it("keeps the absent counsellor's slot, whichever order the slots are read in", async () => {
    for (const [first, second] of [["slotA", "slotB"], ["slotB", "slotA"]]) {
      const docs = Object.fromEntries([first, second].map((id) => [`${C}/timetableSlots/${id}`, id === "slotA" ? slot("fA", "uA") : slot("fB", "uB")]));
      expect(await resolved({ ...docs, [`${C}/leaveRequests/l1`]: leave("slotA") })).toEqual(["slotA"]);
    }
  });

  it("finds the absent counsellor's recreated slot by their login", async () => {
    expect(await resolved({ [`${C}/timetableSlots/newA`]: slot("fA", "uA"), [`${C}/timetableSlots/slotB`]: slot("fB", "uB"), [`${C}/leaveRequests/l1`]: leave("goneA") })).toEqual(["newA"]);
  });

  it("offers a co-counsellor without calling it a shared class or an own subject", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotA`]: slot("fA", "uA"),
      [`${C}/timetableSlots/slotB`]: slot("fB", "uB"),
      [`${C}/sections/sec1`]: { name: "A" },
      [`${C}/facultyMembers/fB`]: { legalName: "BALA", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
      [`${C}/teachingAssignments/aM`]: { facultyId: "fB", sectionId: "sec1", subjectName: "Maths", subjectType: "THEORY" },
    }) as unknown as FirebaseFirestore.Firestore;
    const [period] = await buildPeriodCoverage(db, "c1", "fA", "ME", new Date(2026, 9, 6), new Date(2026, 9, 6), new Set());
    expect(period.isCounselling).toBe(true);
    expect(period.candidates).toEqual([{ facultyId: "fB", facultyName: "BALA", facultyDepartment: "ME", tier: 1, sameDepartment: true }]);
  });
});
