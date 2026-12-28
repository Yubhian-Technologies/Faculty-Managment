import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage, validatePeriodSubstitutions } from "./periodCoverage";

// CRT runs on top of a subject in one period of a section (lib/crt). When either of the two goes on leave, the other
// is already in that class: they are offered first, as a co-teacher is, and labelled as CRT.

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const member = (legalName: string, department: string) => ({ legalName, department, status: "ACTIVE", designation: "Assistant Professor" });

function world() {
  return new FakeFirestore({
    // Maths by fA in sec1, Tuesday period 1, with CRT by fT on top of it.
    [`${C}/timetableSlots/slotM`]: { facultyId: "fA", assignmentId: "aM", day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "subM", subjectName: "Maths", courseId: "co1", year: 3 },
    [`${C}/timetableSlots/crt_sec1_i1`]: { facultyId: "fT", assignmentId: "crt_sec1_i1", kind: "CRT", day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", courseId: "co1", year: 3 },
    // Someone else busy in another section then, and a free colleague.
    [`${C}/timetableSlots/slotX`]: { facultyId: "fB", assignmentId: "aX", day: "TUE", periodNumber: 1, sectionId: "sec2", subjectId: "subX", subjectName: "Physics", courseId: "co1", year: 3 },
    [`${C}/teachingAssignments/aM`]: { facultyId: "fA", sectionId: "sec1", subjectId: "subM", subjectName: "Maths" },
    [`${C}/teachingAssignments/crt_sec1_i1`]: { facultyId: "fT", sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", crt: true },
    [`${C}/subjects/subM`]: { type: "THEORY" },
    [`${C}/sections/sec1`]: { name: "A" },
    [`${C}/facultyMembers/fA`]: member("Asha", "ME"),
    [`${C}/facultyMembers/fT`]: member("Trainer", "T&P"),
    [`${C}/facultyMembers/fB`]: member("Busy", "ME"),
    [`${C}/facultyMembers/fF`]: member("Free", "ME"),
  }) as unknown as FirebaseFirestore.Firestore;
}

describe("substitute picker with CRT in the class", () => {
  it("the subject faculty on leave: the CRT trainer in that class is offered first, labelled CRT, and can be saved", async () => {
    const db = world();
    const [p] = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    expect(p.candidates.map((c) => c.facultyId)).toEqual(["fT", "fF"]);
    expect(p.candidates[0]).toMatchObject({ coTeaching: true, crtInClass: true, tier: 1 });
    const v = await validatePeriodSubstitutions({ db, collegeId: "c1", facultyMemberId: "fA", department: "ME", fromDate: DATE, toDate: DATE, holidayDates: new Set(),
      submitted: [{ date: p.date, timetableSlotId: "slotM", substituteFacultyId: "fT" }], mode: "FULL" });
    expect(v.ok).toBe(true);
  });

  it("the CRT trainer on leave: the subject faculty of that class is offered first", async () => {
    const [p] = await buildPeriodCoverage(world(), "c1", "fT", "T&P", DATE, DATE, new Set());
    expect(p.timetableSlotId).toBe("crt_sec1_i1");
    expect(p.candidates[0]).toMatchObject({ facultyId: "fA", coTeaching: true, crtInClass: true });
    expect(p.candidates.map((c) => c.facultyId)).not.toContain("fB");
  });

  it("a CRT period outside its dates asks for no cover", async () => {
    const db = world();
    await db.collection("colleges").doc("c1").collection("timetableSlots").doc("crt_sec1_i1").set({ activeFrom: "2026-11-01" }, { merge: true });
    expect(await buildPeriodCoverage(db, "c1", "fT", "T&P", DATE, DATE, new Set())).toEqual([]);
    // ... and keeps nobody busy: the trainer is an ordinary free colleague for the subject faculty then.
    const [p] = await buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
    expect(p.candidates.find((c) => c.facultyId === "fT")).toBeDefined();
    expect(p.candidates.find((c) => c.facultyId === "fT")?.crtInClass).toBeUndefined();
  });
});
