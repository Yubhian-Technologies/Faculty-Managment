import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage, validatePeriodSubstitutions } from "./periodCoverage";
import { coverClashes, loadUnavailability } from "./availability";
import { buildAdjustmentRequests } from "./adjustmentRequests";

// Two faculty on one class: the second needs no arrangement and is not asked to accept.

const C = "colleges/c1";
const DATE = new Date(2026, 9, 6); // a Tuesday
const member = (legalName: string) => ({ legalName, department: "ME", status: "ACTIVE", designation: "Assistant Professor", userUid: `u_${legalName}` });
const slot = (facultyId: string, extra: object = {}) => ({ facultyId, assignmentId: `a_${facultyId}`, day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "dti", subjectName: "DTI", courseId: "co1", year: 2, ...extra });

function world(mine: object = {}, theirs: object = {}) {
  return new FakeFirestore({
    [`${C}/timetableSlots/s1`]: slot("fA", mine),
    [`${C}/timetableSlots/s2`]: slot("fB", theirs),
    [`${C}/teachingAssignments/a_fA`]: { facultyId: "fA", sectionId: "sec1", subjectId: "dti", subjectName: "DTI" },
    [`${C}/teachingAssignments/a_fB`]: { facultyId: "fB", sectionId: "sec1", subjectId: "dti", subjectName: "DTI" },
    [`${C}/subjects/dti`]: { type: "THEORY" },
    [`${C}/sections/sec1`]: { name: "A" },
    [`${C}/facultyMembers/fA`]: member("Asha"),
    [`${C}/facultyMembers/fB`]: member("Bhanu"),
    [`${C}/facultyMembers/fF`]: member("Free"),
  }) as unknown as FirebaseFirestore.Firestore;
}

const cover = (db: FirebaseFirestore.Firestore) => buildPeriodCoverage(db, "c1", "fA", "ME", DATE, DATE, new Set());
const submit = (db: FirebaseFirestore.Firestore, date: string, substituteFacultyId: string) => validatePeriodSubstitutions({
  db, collegeId: "c1", facultyMemberId: "fA", department: "ME", fromDate: DATE, toDate: DATE, holidayDates: new Set(),
  submitted: [{ date, timetableSlotId: "s1", substituteFacultyId }], mode: "FULL",
});

describe("a class with a second faculty", () => {
  it("names them as the cover, saved as already accepted", async () => {
    const db = world();
    const [p] = await cover(db);
    expect(p.coFaculty?.facultyId).toBe("fB");
    const v = await submit(db, p.date, "fB");
    if (!v.ok) throw new Error(v.error);
    expect(v.resolved[0].coFaculty).toBe(true);
    const [asked] = await buildAdjustmentRequests(db, "c1", v.resolved, null);
    expect(asked.status).toBe("ACCEPTED");
    // Also the point of contact: asked, as anyone else.
    const [contact] = await buildAdjustmentRequests(db, "c1", v.resolved, { uid: "u_Bhanu", name: "Bhanu" });
    expect(contact.status).toBe("PENDING");
  });

  it("someone else can still be picked, and is asked", async () => {
    const db = world();
    const [p] = await cover(db);
    const v = await submit(db, p.date, "fF");
    if (!v.ok) throw new Error(v.error);
    expect(v.resolved[0].coFaculty).toBeUndefined();
    expect((await buildAdjustmentRequests(db, "c1", v.resolved, null))[0].status).toBe("PENDING");
  });

  it("is not assumed for a split lab (different students)", async () => {
    const [p] = await cover(world({ labBatch: "B1", batchPinned: true }, { labBatch: "B2", batchPinned: true }));
    expect(p.coFaculty).toBeUndefined();
  });

  it("does not stop the second faculty applying for their own leave", async () => {
    const db = world();
    const [p] = await cover(db);
    const v = await submit(db, p.date, "fB");
    if (!v.ok) throw new Error(v.error);
    await db.collection("colleges").doc("c1").collection("leaveRequests").doc("l1").set({ uid: "u_Asha", status: "APPROVED", fromDate: p.date, toDate: p.date, periodSubstitutions: v.resolved });
    const u = await loadUnavailability(db, "c1", p.date, p.date);
    expect(coverClashes(u, "fB", { fromISO: p.date, toISO: p.date })).toEqual([]);
  });
});
