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

// The same reading as their day in Mark Attendance: a shared theory class one faculty gave to a colleague teaching
// another subject is not the co-faculty's either, so their leave asks no cover for it.
describe("a shared class the co-faculty handed away", () => {
  const ISO = "2026-10-06";
  const leg = (extra: object = {}) => ({
    slotId: "s2", day: "TUE", periodNumber: 1, sectionId: "sec1", sectionName: "A", department: "ME", courseId: "co1", year: 2,
    startTime: "09:00", endTime: "09:50",
    fromFacultyId: "fB", fromFacultyName: "Bhanu", fromAssignmentId: "a_fB", fromSubjectId: "dti", fromSubjectName: "DTI",
    toFacultyId: "fF", toFacultyName: "Free", toAssignmentId: "a_fF", toSubjectId: "heat", toSubjectName: "Heat Transfer",
    ...extra,
  });

  async function handedOver(opts: { leg?: object; adjustment?: object; mine?: object; theirs?: object; type?: string } = {}) {
    const db = world(opts.mine, opts.theirs);
    const college = db.collection("colleges").doc("c1");
    if (opts.type) await college.collection("subjects").doc("dti").set({ type: opts.type });
    await college.collection("classAdjustments").doc("adj1").set({ status: "ACCEPTED", date: ISO, legs: [leg(opts.leg)], ...opts.adjustment });
    return db;
  }

  it("asks no cover for it, and the leave can be submitted without one", async () => {
    const db = await handedOver();
    expect(await cover(db)).toEqual([]);
    const v = await validatePeriodSubstitutions({
      db, collegeId: "c1", facultyMemberId: "fA", department: "ME", fromDate: DATE, toDate: DATE, holidayDates: new Set(), submitted: [], mode: "FULL",
    });
    expect(v).toEqual({ ok: true, resolved: [] });
  });

  it.each([
    ["the hand-over is not accepted yet", { adjustment: { status: "PENDING" } }],
    ["it was on another date", { adjustment: { date: "2026-10-13" } }],
    ["the colleague teaches the same subject", { leg: { toSubjectId: "dti", toSubjectName: "DTI" } }],
    ["it is a lab, even one with no batches", { type: "PRACTICAL" }],
    ["each has their own lab batch", { mine: { labBatch: "B1", batchPinned: true }, theirs: { labBatch: "B2", batchPinned: true } }],
    ["each has their own elective batch", { mine: { electiveBatch: "1" }, theirs: { electiveBatch: "1" } }],
    ["it was another period", { leg: { periodNumber: 2, slotId: "other" } }],
  ])("still asks cover when %s", async (_why, opts) => {
    const periods = await cover(await handedOver(opts));
    expect(periods.map((p) => p.timetableSlotId)).toEqual(["s1"]);
  });

  it("still asks cover when the applicant is the one it was handed to", async () => {
    const periods = await cover(await handedOver({ leg: { toFacultyId: "fA", toFacultyName: "Asha", toAssignmentId: "a_fA" } }));
    expect(periods.length).toBeGreaterThan(0);
  });
});
