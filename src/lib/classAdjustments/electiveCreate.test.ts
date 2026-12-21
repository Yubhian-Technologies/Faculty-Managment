import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { invalidateClassAdjustmentCache } from "./inForce";
import { buildOptions, createAdjustment, AdjustmentError } from "./server";

// Creating the adjustment of an ELECTIVE batch through the real server path: the batch is ONE option (not one per section),
// any colleague teaching in one of its sections can take it, and a single adjustment with a leg per section is stored.

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday; "today" is the day before
const SECTIONS = [["sec1", "CSE-A", "aA1"], ["sec2", "CSE-B", "aA2"], ["sec3", "CSE-C", "aA3"]] as const;

function seed() {
  const docs: Record<string, Record<string, unknown>> = {
    [`${C}/facultyMembers/fA`]: { name: "Asha", department: "CSE", userUid: "uA" },
    [`${C}/facultyMembers/fB`]: { name: "Bala", department: "CSE", userUid: "uB" },
    [`${C}/courseYearTimings/co1_year2`]: { courseId: "co1", year: 2, collegeEndTime: "16:00", periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }] },
    // Bala teaches an ordinary subject in ONE of the three sections only.
    [`${C}/teachingAssignments/aB2`]: { facultyId: "fB", sectionId: "sec2", sectionName: "CSE-B", subjectId: "subB", subjectName: "Physics", courseId: "co1", year: 2, department: "CSE", semester: 3 },
  };
  for (const [sectionId, sectionName, assignmentId] of SECTIONS) {
    docs[`${C}/teachingAssignments/${assignmentId}`] = {
      facultyId: "fA", sectionId, sectionName, subjectId: "subE", subjectName: "Cloud Computing", courseId: "co1", year: 2, department: "CSE", semester: 3,
      electiveGroupId: "g1", electiveBatch: "B1",
    };
    docs[`${C}/timetableSlots/slot_${sectionId}`] = {
      facultyId: "fA", assignmentId, day: "TUE", periodNumber: 1, sectionId, subjectId: "subE", subjectName: "Cloud Computing",
      courseId: "co1", year: 2, department: "CSE", electiveGroupId: "g1", electiveBatch: "B1",
    };
  }
  return new FakeFirestore(docs);
}

describe("elective batch: one option, one adjustment", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T04:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("the three section slots are ONE option; a colleague of just one section can take it; no swaps", async () => {
    const db = seed() as unknown as FirebaseFirestore.Firestore;
    const { periods } = await buildOptions(db, "c1", "fA", DATE);
    expect(periods).toHaveLength(1);
    const p = periods[0];
    expect(p.sectionName).toBe("CSE-A, CSE-B, CSE-C");
    expect(p.elective?.slots.map((s) => s.sectionId)).toEqual(["sec1", "sec2", "sec3"]);
    expect(p.candidates.map((c) => c.facultyId)).toEqual(["fB"]);
    expect(p.candidates[0].swaps).toEqual([]);
    // the only "subject" to pick is the elective itself (the colleague records its attendance)
    expect(p.candidates[0].assignments).toEqual([{ id: "aA1", subjectName: "Cloud Computing" }]);
  });

  it("creating it stores ONE adjustment with a leg per section, all to the same colleague, on the giver's assignments", async () => {
    const fake = seed();
    const db = fake as unknown as FirebaseFirestore.Firestore;
    const actor = { uid: "uA", name: "Asha", asHod: false };
    const r = await createAdjustment(db, "c1", actor, { kind: "ADJUST", date: DATE, requesterFacultyId: "fA", slotId: "slot_sec1", toFacultyId: "fB", toAssignmentId: "aA1" });
    expect(r.status).toBe("PENDING");
    const docs = [...fake.docs.entries()].filter(([k]) => k.startsWith(`${C}/classAdjustments/`));
    expect(docs).toHaveLength(1);
    const a = docs[0][1] as { legs: { sectionId: string; toFacultyId: string; toAssignmentId: string; fromAssignmentId: string; elective?: { batch: string } }[] };
    expect(a.legs.map((l) => [l.sectionId, l.toFacultyId, l.toAssignmentId, l.fromAssignmentId, l.elective?.batch])).toEqual([
      ["sec1", "fB", "aA1", "aA1", "B1"], ["sec2", "fB", "aA2", "aA2", "B1"], ["sec3", "fB", "aA3", "aA3", "B1"],
    ]);
    // all three periods are now locked: the batch cannot be requested again or split
    const again = await buildOptions(db, "c1", "fA", DATE);
    expect(again.periods[0].blocked).toMatch(/already in an adjustment/);
  });

  it("an elective cannot be swapped", async () => {
    const db = seed() as unknown as FirebaseFirestore.Firestore;
    await expect(createAdjustment(db, "c1", { uid: "uA", name: "Asha", asHod: false }, {
      kind: "SWAP", date: DATE, requesterFacultyId: "fA", slotId: "slot_sec1", toFacultyId: "fB", toAssignmentId: "aA1",
    })).rejects.toBeInstanceOf(AdjustmentError);
  });
});
