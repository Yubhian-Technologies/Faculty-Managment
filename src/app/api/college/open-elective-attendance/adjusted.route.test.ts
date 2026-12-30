import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { invalidateClassAdjustmentCache } from "@/lib/classAdjustments/inForce";

// The colleague an elective batch was handed to (Adjust a Class) marks it from the Elective Classes card.

const h = vi.hoisted(() => ({ db: null as unknown, uid: "uB" }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async (_db: unknown, _c: string, uid: string) => (uid === "uB" ? "fB" : "fC") }));
vi.mock("@/lib/openElectives/rosterFilter", () => ({ enrolledStudentIds: async () => new Set(["st1", "st2"]) }));
vi.mock("@/lib/students/sectionRosterCache", () => ({
  fetchSectionStudentsCached: async (_ref: unknown, q: { sectionName: string }) =>
    q.sectionName === "CSE-A" ? [{ id: "st1", rollNumber: "001", name: "One" }] : [{ id: "st2", rollNumber: "002", name: "Two" }],
}));

import { GET } from "./route";

const DATE = "2026-10-06"; // Tuesday
const C = "colleges/c1";
const SECTIONS = [["sec1", "CSE-A", "aA1"], ["sec2", "CSE-B", "aA2"]] as const;

function seed(status: "ACCEPTED" | "PENDING") {
  const docs: Record<string, Record<string, unknown>> = {
    [`${C}/courseYearTimings/co1_year2`]: { courseId: "co1", year: 2, collegeEndTime: "16:00", periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }] },
    [`${C}/facultyMembers/fB`]: { name: "Bala" },
    [`${C}/classAdjustments/adjE`]: {
      date: DATE, status, kind: "ADJUST",
      legs: SECTIONS.map(([sectionId, sectionName, assignmentId]) => ({
        slotId: `slot_${sectionId}`, day: "TUE", periodNumber: 1, startTime: "09:00", endTime: "10:00",
        department: "CSE", courseId: "co1", year: 2, sectionId, sectionName,
        fromFacultyId: "fA", fromFacultyName: "Asha", fromAssignmentId: assignmentId, fromSubjectId: "subE", fromSubjectName: "Testing",
        toFacultyId: "fB", toFacultyName: "Bala", toAssignmentId: assignmentId, toSubjectId: "subE", toSubjectName: "Testing",
        elective: { groupId: "g1", batch: "B1" },
      })),
    },
  };
  for (const [sectionId, sectionName, assignmentId] of SECTIONS) {
    const shared = { facultyId: "fA", sectionId, subjectId: "subE", subjectName: "Testing", courseId: "co1", year: 2, department: "CSE", electiveGroupId: "g1", electiveBatch: "B1" };
    docs[`${C}/timetableSlots/slot_${sectionId}`] = { ...shared, assignmentId, day: "TUE", periodNumber: 1 };
    docs[`${C}/teachingAssignments/${assignmentId}`] = { ...shared, sectionName, subjectCode: "STM", facultyName: "Asha" };
  }
  return new FakeFirestore(docs);
}

const call = () => GET(new Request(`http://x/api?groupId=g1&batch=B1&periodNumber=1&date=${DATE}`));

describe("elective batch handed over through Adjust a Class", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-06T03:45:00Z")); // 09:15 IST
    invalidateClassAdjustmentCache();
    h.uid = "uB";
  });
  afterEach(() => vi.useRealTimers());

  it("the colleague gets the batch's students from every section", async () => {
    h.db = seed("ACCEPTED");
    const res = await call();
    const body = await res.json();
    expect([res.status, body.error]).toEqual([200, undefined]);
    expect(body.covering).toBe(true);
    expect(body.students.map((s: { id: string }) => s.id)).toEqual(["st1", "st2"]);
  });

  it("not before it is accepted, and not for anyone else", async () => {
    h.db = seed("PENDING");
    expect((await call()).status).toBe(403);
    invalidateClassAdjustmentCache();
    h.db = seed("ACCEPTED");
    h.uid = "uC";
    expect((await call()).status).toBe(403);
  });
});
