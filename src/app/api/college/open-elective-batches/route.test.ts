import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Two subjects of a group may both have a "B1", and the group is used again the next year.

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod", role: "HOD", email: "h@x" }) }));
vi.mock("@/lib/openElectives/enrollAuthority", () => ({ enrollAuthority: async () => ({ any: true, departments: ["CSE"], canEnroll: async () => true }) }));
vi.mock("@/lib/openElectives/rosterFilter", () => ({ groupOfSubject: async () => new Map([["s1", "g1"], ["s2", "g1"]]) }));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", () => ({ resolveRequestedSemester: async () => ({ ok: true }) }));
vi.mock("@/lib/faculty/facultyGroupsSwitch", () => ({ facultyGroupsOn: async () => false }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/teaching/deleteAssignment", () => ({
  ASSIGNMENT_HAS_HISTORY_MESSAGE: "history", AssignmentHasHistoryError: class extends Error {},
  findAssignmentHistory: async () => ({}),
  deleteAssignmentWithSlots: async (db: FakeFirestore, c: string, id: string) => { await db.collection("colleges").doc(c).collection("teachingAssignments").doc(id).delete(); },
}));

import { DELETE, GET, POST } from "./route";
import { lockedBatches } from "@/lib/openElectives/batchRoster";

const C = "colleges/c1";
const TA = `${C}/teachingAssignments/`;
let db: FakeFirestore;

beforeEach(() => {
  const docs: Record<string, Record<string, unknown>> = {
    [`${C}/facultyMembers/fA`]: { legalName: "Asha" },
    [`${C}/facultyMembers/fB`]: { legalName: "Bala" },
    [`${C}/sections/sec1`]: { department: "CSE", name: "CSE-A", courseId: "co1", courseName: "B.Tech", year: 3 },
    // Last year's records of subject s1, batch B1, saved before the year was on the section record.
    [`${TA}elective_g1_s1_B1_sec1`]: { electiveGroupId: "g1", electiveBatch: "B1", subjectId: "s1", sectionId: "sec1", timetableSemester: 1, facultyId: "fB", facultyName: "Bala" },
    [`${TA}elective_g1_s1_B1_load`]: { electiveGroupId: "g1", electiveBatch: "B1", subjectId: "s1", semester: 1, academicYear: "2025-26", facultyId: "fB", facultyName: "Bala" },
  };
  for (const [sid, student] of [["s1", "st1"], ["s2", "st2"]]) {
    docs[`${C}/subjects/${sid}`] = { name: sid, code: sid };
    docs[`${C}/students/${student}`] = { name: student, courseId: "co1", year: 3, section: "CSE-A", department: "CSE" };
    docs[`${C}/openElectiveEnrollments/${student}`] = { groupId: "g1", subjectId: sid, studentId: student, academicYear: "2026-27", semester: 1, electiveBatch: "B1", department: "CSE" };
  }
  db = new FakeFirestore(docs);
  h.db = db;
});

const assign = (subjectId: string, facultyId: string) => POST(new Request("http://x/api", { method: "POST", body: JSON.stringify({ subjectId, batch: "B1", facultyId, semester: 1 }) }));
const facultyOf = async (subjectId: string) => (await (await GET(new Request(`http://x/api?subjectId=${subjectId}&semester=1`))).json()).batches[0].faculty?.facultyName ?? null;
const ids = async () => (await db.collection("colleges").doc("c1").collection("teachingAssignments").get()).docs.map((d) => d.id).sort();

describe("elective batches with the same name", () => {
  it("last year's faculty does not hold this year's batch", async () => {
    expect(await facultyOf("s1")).toBeNull();
    expect((await lockedBatches(db as never, "c1", "g1", 1, "2026-27")).size).toBe(0);
    expect((await assign("s1", "fA")).status).toBe(201);
    expect(await ids()).toHaveLength(4); // last year's two are untouched
  });

  it("two subjects keep their own B1, faculty and removal", async () => {
    expect((await assign("s1", "fA")).status).toBe(201);
    expect(await facultyOf("s2")).toBeNull();
    expect((await assign("s2", "fA")).status).toBe(201); // the same faculty must not overwrite s1's records
    expect(await ids()).toHaveLength(6);
    const res = await DELETE(new Request("http://x/api?subjectId=s2&batch=B1&semester=1", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect([await facultyOf("s1"), await facultyOf("s2")]).toEqual(["ASHA", null]);
  });

  it("assigning again updates the same records, including ones saved under the old ids", async () => {
    await db.collection("colleges").doc("c1").collection("teachingAssignments").doc("elective_g1_s1_B1_load").update({ academicYear: "2026-27" });
    expect((await assign("s1", "fB")).status).toBe(201);
    expect(await ids()).toEqual(["elective_g1_s1_B1_load", "elective_g1_s1_B1_sec1"]);
    expect((await assign("s1", "fA")).status).toBe(409);
  });
});
