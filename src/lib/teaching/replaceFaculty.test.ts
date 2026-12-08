import { describe, expect, it } from "vitest";
import type { DraftSlot } from "@/types";
import type { Firestore } from "firebase-admin/firestore";
import { FakeFirestore } from "@/test-support/fakeFirestore";
import { allocationFields } from "@/lib/teaching/requestAllocations";
import { moveKey, reassignAllocation, reassignDraftSlots, replaceAssignmentFaculty } from "./replaceFaculty";

const to = { facultyId: "new", facultyName: "New Person" };

describe("moveKey", () => {
  it("moves the old faculty's entry to the new faculty", () => {
    expect(moveKey({ old: "Batch 1", other: "Batch 2" }, "old", "new")).toEqual({ other: "Batch 2", new: "Batch 1" });
  });
  it("leaves the map alone when there is nothing to move, or the new faculty already has an entry", () => {
    const none = { other: "Batch 2" };
    expect(moveKey(none, "old", "new")).toBe(none);
    const both = { old: "Batch 1", new: "Batch 2" };
    expect(moveKey(both, "old", "new")).toBe(both);
    expect(moveKey(undefined, "old", "new")).toBeUndefined();
  });
});

describe("reassignDraftSlots", () => {
  const slot = (assignmentId: string, facultyId: string): DraftSlot => ({
    assignmentId, facultyId, facultyName: facultyId, subjectId: "s", subjectName: "S", subjectType: "THEORY", day: "MON", periodNumber: 1,
  });
  it("gives only this assignment's periods to the new faculty", () => {
    const out = reassignDraftSlots([slot("a1", "old"), slot("a2", "x")], "a1", to)!;
    expect(out.map((s) => [s.assignmentId, s.facultyId, s.facultyName])).toEqual([["a1", "new", "New Person"], ["a2", "x", "x"]]);
  });
  it("returns null when the draft has none of this assignment's periods", () => {
    expect(reassignDraftSlots([slot("a2", "x")], "a1", to)).toBeNull();
    expect(reassignDraftSlots(undefined, "a1", to)).toBeNull();
  });
});

describe("reassignAllocation", () => {
  it("changes only the allocation made for this assignment", () => {
    const out = reassignAllocation({
      allocations: [
        { facultyId: "old", facultyName: "Old", teachingAssignmentId: "a1", busyPeriods: [] },
        { facultyId: "y", facultyName: "Y", teachingAssignmentId: "a2", busyPeriods: [] },
      ],
    } as never, "a1", to);
    expect(out.map((a) => [a.teachingAssignmentId, a.facultyId, a.facultyName])).toEqual([["a1", "new", "New Person"], ["a2", "y", "Y"]]);
  });
  it("reads an older single-faculty request the same way", () => {
    const out = reassignAllocation({ allocatedFacultyId: "old", allocatedFacultyName: "Old", teachingAssignmentId: "a1" } as never, "a1", to);
    expect(out).toEqual([{ facultyId: "new", facultyName: "New Person", teachingAssignmentId: "a1", busyPeriods: [] }]);
  });
});

// Replace Faculty through another department's request: the same assignment, its attendance and marks all move to
// the new faculty; the request that lent the OLD faculty lets go of it; the accepted request is ALLOCATED.
describe("replaceAssignmentFaculty", () => {
  it("moves everything of the assignment to the new faculty and settles the requests", async () => {
    const fake = new FakeFirestore();
    const c = "colleges/c1";
    fake.seed(`${c}/facultyMembers/fX`, { legalName: "X", userUid: "uX", department: "CSE", status: "ACTIVE" });
    fake.seed(`${c}/facultyMembers/fY`, { legalName: "Y", userUid: "uY", department: "ECE", status: "ACTIVE" });
    fake.seed(`${c}/facultyMembers/fS`, { legalName: "S", userUid: "uS", department: "CSE", status: "ACTIVE" });
    fake.seed(`${c}/teachingAssignments/ta1`, {
      facultyId: "fX", facultyName: "X", sectionId: "s1", subjectId: "sub1", courseId: "co1", year: 1, department: "CSE",
    });
    fake.seed(`${c}/timetableSlots/sl1`, { assignmentId: "ta1", facultyId: "fX", facultyName: "X", sectionId: "s1", day: "MON", periodNumber: 1 });
    // Marked by X; marked by a leave substitute S standing in for X.
    fake.seed(`${c}/studentAttendance/a1`, { assignmentId: "ta1", facultyId: "uX", facultyName: "X", status: "SUBMITTED", date: "2026-01-05" });
    fake.seed(`${c}/studentAttendance/a2`, {
      assignmentId: "ta1", facultyId: "uS", facultyName: "S", substituteForFacultyId: "fX", substituteForFacultyName: "X",
      status: "SUBMITTED", date: "2026-01-06",
    });
    fake.seed(`${c}/internalExamMarks/ta1`, { facultyId: "uX", facultyName: "X", status: "SUBMITTED" });
    // X was lent by CSE through an old request; Y comes through a new Replace Faculty request to ECE.
    fake.seed(`${c}/facultyAssignmentRequests/old`, {
      status: "ALLOCATED", targetDepartmentName: "CSE",
      ...allocationFields([{ facultyId: "fX", facultyName: "X", teachingAssignmentId: "ta1", busyPeriods: [] }]),
    });
    fake.seed(`${c}/facultyAssignmentRequests/rep`, { status: "PENDING", targetDepartmentName: "ECE", replaceAssignmentId: "ta1" });

    const db = fake as unknown as Firestore;
    const via = {
      requestId: "rep",
      apply: (r: { status: string }, allocations: Parameters<typeof allocationFields>[0]) =>
        r.status !== "PENDING" ? "This request has already been handled." : { status: "ALLOCATED", ...allocationFields(allocations) },
    };
    const res = await replaceAssignmentFaculty({ db, collegeId: "c1", assignmentId: "ta1", newFacultyId: "fY", writer: { uid: "hod", name: "HOD" }, via });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.movedSessions).toBe(2);
    expect(fake.read(`${c}/teachingAssignments/ta1`)).toMatchObject({ facultyId: "fY", facultyName: "Y" });
    expect(fake.read(`${c}/timetableSlots/sl1`)).toMatchObject({ facultyId: "fY" });
    expect(fake.read(`${c}/studentAttendance/a1`)).toMatchObject({ facultyId: "uY", facultyName: "Y", replacedFaculty: { facultyId: "uX", facultyName: "X" } });
    // The substitute keeps their session; only whose class it was follows.
    expect(fake.read(`${c}/studentAttendance/a2`)).toMatchObject({ facultyId: "uS", substituteForFacultyId: "fY", substituteForFacultyName: "Y" });
    expect(fake.read(`${c}/internalExamMarks/ta1`)).toMatchObject({ facultyId: "uY", status: "SUBMITTED" });
    expect(fake.read(`${c}/facultyAssignmentRequests/old`)).toMatchObject({ status: "REPLACED", allocations: [], teachingAssignmentIds: [] });
    expect(fake.read(`${c}/facultyAssignmentRequests/rep`)).toMatchObject({
      status: "ALLOCATED", allocatedFacultyId: "fY", teachingAssignmentIds: ["ta1"],
    });

    // Accepting the same request again is refused and changes nothing.
    const again = await replaceAssignmentFaculty({ db, collegeId: "c1", assignmentId: "ta1", newFacultyId: "fS", writer: { uid: "hod", name: "HOD" }, via });
    expect(again).toMatchObject({ ok: false, status: 409 });
    expect(fake.read(`${c}/teachingAssignments/ta1`)).toMatchObject({ facultyId: "fY" });
  });
});
