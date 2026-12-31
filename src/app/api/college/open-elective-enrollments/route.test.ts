import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A late joiner of a batch that already has its faculty, and removing a subject students are enrolled in.

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod", role: "HOD", email: "h@x" }) }));
vi.mock("@/lib/openElectives/enrollAuthority", () => ({ enrollAuthority: async () => ({ any: true, departments: ["CSE"], canEnroll: async () => true }) }));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", async (original) => ({ ...(await original<typeof import("@/lib/college/semester")>()), resolveRequestedSemester: async () => ({ ok: true }), matchesCurrentSemester: (a: unknown, b: unknown) => a == null || a === b }));
vi.mock("@/lib/crt/server", () => ({ syncCrtSlots: async () => {} }));

import { POST } from "./route";
import { PATCH } from "../open-elective-groups/route";

const C = "colleges/c1";
let db: FakeFirestore;

beforeEach(() => {
  const batch = { electiveGroupId: "g1", electiveBatch: "B1", subjectId: "s1", subjectName: "One", facultyId: "fA", facultyName: "Asha" };
  const docs: Record<string, Record<string, unknown>> = {
    [`${C}/openElectiveGroups/g1`]: { catalogId: "cat", regulation: "R23", subjectIds: ["s1", "s2"] },
    [`${C}/subjects/s1`]: { category: "OEC", catalogId: "cat" },
    [`${C}/subjects/s2`]: { category: "OEC", catalogId: "cat" },
    [`${C}/sections/sec1`]: { department: "CSE", name: "A", courseId: "co1", courseName: "B.Tech", year: 3 },
    [`${C}/sections/sec2`]: { department: "CSE", name: "B", courseId: "co1", courseName: "B.Tech", year: 3 },
    [`${C}/teachingAssignments/a1`]: { ...batch, sectionId: "sec1", sectionName: "A", department: "CSE", courseId: "co1", year: 3, timetableSemester: 1, electiveYear: "2026-27" },
    [`${C}/teachingAssignments/load`]: { ...batch, semester: 1, academicYear: "2026-27", section: "CSE A" },
    [`${C}/timetableSlots/t1`]: { ...batch, assignmentId: "a1", sectionId: "sec1", day: "TUE", periodNumber: 2, semester: 1, academicYear: "2026-27" },
  };
  for (const [id, section] of [["st1", "A"], ["st2", "B"]]) {
    docs[`${C}/students/${id}`] = { name: id, department: "CSE", courseId: "co1", year: 3, section };
    docs[`${C}/openElectiveEnrollments/g1__2026-27__s1__${id}`] = { groupId: "g1", subjectId: "s1", studentId: id, academicYear: "2026-27", semester: 1, ...(id === "st1" ? { electiveBatch: "B1" } : {}) };
  }
  db = new FakeFirestore(docs);
  h.db = db;
});

const post = async (body: Record<string, unknown>) => (await POST(new Request("http://x/api", { method: "POST", body: JSON.stringify({ groupId: "g1", semester: 1, ...body }) }))).json();
const all = async (name: string) => (await db.collection("colleges").doc("c1").collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
const join = () => post({ setBatch: true, electiveBatch: "B1", studentIds: ["st2"] });

describe("late joiner of a batch with a faculty", () => {
  it("gives a new section the class and the batch's periods, once", async () => {
    expect(await join()).toEqual({ enrolled: 1, skipped: [] });
    const slots = await all("timetableSlots");
    expect(slots.map((s) => s.sectionId).sort()).toEqual(["sec1", "sec2"]);
    expect(slots.find((s) => s.sectionId === "sec2")).toMatchObject({ day: "TUE", periodNumber: 2, electiveBatch: "B1", facultyId: "fA" });
    const rows = await all("teachingAssignments");
    expect(rows).toHaveLength(3);
    expect(rows.find((a) => a.id === "load")!.section).toBe("CSE A + B");
  });

  it("is refused when the section has another class then, leaving nothing behind", async () => {
    await db.collection("colleges").doc("c1").collection("timetableSlots").doc("core").set({ sectionId: "sec2", day: "TUE", periodNumber: 2, semester: 1, subjectId: "math" });
    const res = await join();
    expect([res.enrolled, res.skipped[0].reason]).toEqual([0, "Section B already has another class on TUE period 2"]);
    expect(await all("teachingAssignments")).toHaveLength(2);
  });

  it("still cannot take a student out of that batch", async () => {
    const res = await post({ subjectId: null, studentIds: ["st1"] });
    expect(res.skipped[0].reason).toMatch(/B1 already has a faculty/);
  });
});

describe("removing a subject from a group", () => {
  const patch = (subjectIds: string[]) => PATCH(new Request("http://x/api", { method: "PATCH", body: JSON.stringify({ id: "g1", subjectIds }) }));

  it("is refused while students are enrolled in it", async () => {
    expect((await patch(["s2"])).status).toBe(409);
  });

  it("is allowed for a subject with no students", async () => {
    expect((await patch(["s1"])).status).toBe(200);
  });
});
