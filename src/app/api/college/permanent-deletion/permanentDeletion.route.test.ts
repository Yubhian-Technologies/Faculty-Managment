import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Permanent Deletion: blockers, the 30-day backup, held claims and an exact restore.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  auth: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeAuth,
  session: { collegeId: "c1", uid: "p1", role: "PRINCIPAL" },
}));
// The password confirmation of critical deletes is tested in lib/auth/passwordConfirm.test.ts; here it is accepted.
vi.mock("@/lib/auth/passwordConfirm", () => ({ requirePasswordConfirm: async () => null }));
vi.mock("@/lib/auth/verifySession", () => ({
  isCollegeAdmin: () => false,
  requireCollegeMember: async (...roles: string[]) => {
    if (roles.length && !roles.includes(h.session.role)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => h.auth }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["CSE"] }),
  canHodManageFacultyDepartment: (_s: unknown, d: string) => d === "CSE",
}));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlyBlockers: async () => [] }));
vi.mock("@/lib/teaching/assignmentSemester", () => ({ markEndedAssignments: async (_db: unknown, _c: string, list: unknown[]) => list }));
vi.mock("@/lib/gatePasses/keepCurrent", () => ({ syncGatePassesOfStudents: async () => {} }));

import { GET, PATCH, POST } from "./route";
import { reserveEmployeeId } from "@/lib/firestore/employeeIdKeys";
import { reserveStudentMobile } from "@/lib/students/studentMobile";
import { claimStudentRoll } from "@/lib/students/rollIdentity";

const C = "colleges/c1";
const fs = () => h.db as unknown as FirebaseFirestore.Firestore;
const send = (method: typeof POST, body: unknown) => method(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));
const del = (kind: string, ids: string[], extra: Record<string, unknown> = {}) => send(POST, { kind, ids, reason: "Duplicate entry", confirm: "DELETE", ...extra });
const login = (uid: string, role: string) => {
  h.db.docs.set(`${C}/users/${uid}`, { uid, role, name: uid, isActive: true });
  h.db.docs.set(`systemUsers/${uid}`, { uid, role, collegeId: "c1" });
  h.auth.users.set(uid, { uid, email: `${uid}@x.in`, password: "p", disabled: false, customClaims: {} });
};
const faculty = { legalName: "A", userUid: "u1", department: "CSE", employeeId: "E1", joiningDate: new Date("2020-01-01") };
const student = { name: "Stu", department: "CSE", year: 2, section: "A", courseId: "k", rollNumber: "R1", mobileNo: "9000000001", uid: "s-uid", status: "REGULAR" };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.session = { collegeId: "c1", uid: "p1", role: "PRINCIPAL" };
  h.auth = new FakeAuth();
  h.db = new FakeFirestore({
    [C]: { name: "College" },
    [`${C}/facultyMembers/f1`]: faculty,
    [`${C}/students/st1`]: student,
    [`${C}/students/st1/departmentHistory/h1`]: { year: 1 },
    [`${C}/sections/y2A`]: { name: "A", year: 2, department: "CSE", courseId: "k" },
  });
  login("u1", "PANEL_MEMBER");
  login("s-uid", "STUDENT");
});

describe("delete -> restore", () => {
  it.each([["faculty", "f1", "facultyMembers", "u1", faculty], ["student", "st1", "students", "s-uid", student]] as const)(
    "%s: moved to the backup, login off, then exactly as before", async (kind, id, collection, uid, data) => {
      expect((await (await del(kind, [id])).json()).deleted).toEqual([id]);
      expect(h.db.get(`${C}/${collection}/${id}`)).toBeUndefined();
      expect(h.db.get(`${C}/deletedRecords/${kind}_${id}`)).toMatchObject({ reason: "Duplicate entry", status: "PENDING" });
      expect(h.auth.users.get(uid)!.disabled).toBe(true);

      const list = await (await GET(new Request("http://localhost/x"))).json();
      expect(list.records[0]).toMatchObject({ kind, id, loginNotDisabled: false });
      expect(list.records[0]).not.toHaveProperty("data");

      expect((await send(PATCH, { kind, id })).status).toBe(200);
      expect(h.db.get(`${C}/${collection}/${id}`)).toEqual(data);
      expect(h.db.get(`${C}/deletedRecords/${kind}_${id}`)).toBeUndefined();
      expect(h.auth.users.get(uid)!.disabled).toBe(false);
      expect(h.db.get(`${C}/users/${uid}`)!.isActive).toBe(true);
    });

  it("keeps the claims while in backup", async () => {
    await del("faculty", ["f1"]);
    await del("student", ["st1"]);
    await expect(reserveEmployeeId(fs(), "c1", "E1", { collection: "facultyMembers", id: "f9" })).rejects.toThrow();
    await expect(reserveStudentMobile(fs(), "c1", "9000000001", "st9")).rejects.toThrow();
    expect(await claimStudentRoll(fs(), { roll: "R1", collegeId: "c1", studentDocId: "st9" }, new Date(Date.now() + 86_400_000))).toMatchObject({ ok: false });
  });

  it("a student whose section is gone comes back Unassigned", async () => {
    await del("student", ["st1"]);
    h.db.docs.delete(`${C}/sections/y2A`);
    await send(PATCH, { kind: "student", id: "st1" });
    expect(h.db.get(`${C}/students/st1`)).toMatchObject({ section: "" });
  });
});

describe("the dialog's own list", () => {
  const people = async (kind: string) => (await (await GET(new Request(`http://localhost/x?view=people&kind=${kind}`))).json()).people as { id: string; detail: string }[];

  it("has every record, with no page or filter from the caller", async () => {
    for (let i = 0; i < 60; i++) h.db.docs.set(`${C}/students/n${i}`, { ...student, rollNumber: `N${i}`, uid: "" });
    expect(await people("student")).toHaveLength(61);
  });

  it("carries what the filters need, defaulting a missing status", async () => {
    h.db.docs.set(`${C}/courses/k`, { name: "B.Tech" });
    h.db.docs.set(`${C}/students/st1`, { ...student, status: undefined });
    const [row] = (await (await GET(new Request("http://localhost/x?view=people&kind=student"))).json()).people;
    expect(row.filters).toEqual({ course: "B.Tech", department: "CSE", year: "2", section: "A", status: "REGULAR" });
  });

  it("an HOD gets only their own departments", async () => {
    h.db.docs.set(`${C}/facultyMembers/f2`, { ...faculty, department: "ECE", userUid: "u2" });
    h.session = { collegeId: "c1", uid: "h1", role: "HOD" };
    expect((await people("faculty")).map((p) => p.id)).toEqual(["f1"]);
  });
});

describe("what is affected, before deleting", () => {
  const impact = async (kind: string, ids: string) => (await GET(new Request(`http://localhost/x?view=impact&kind=${kind}&ids=${ids}`))).json();

  it("counts what goes and what stays, and changes nothing", async () => {
    h.db.docs.set(`${C}/studentDocuments/d1`, { studentId: "st1" });
    h.db.docs.set(`${C}/payments/p1`, { studentId: "st1" });
    expect(await impact("student", "st1")).toEqual({
      blocked: [], loginsOff: 1, loginsKept: 0,
      related: [{ label: "Documents", kept: false, count: 1 }, { label: "Payments", kept: true, count: 1 }],
    });
    expect(h.db.get(`${C}/students/st1`)).toBeDefined();
    expect(h.auth.users.get("s-uid")!.disabled).toBe(false);
  });

  it("names what would be refused, and a login that would stay", async () => {
    h.db.docs.set(`${C}/bookLoans/l`, { studentId: "st1", status: "ACTIVE" });
    expect((await impact("student", "st1")).blocked).toMatchObject([{ id: "st1", name: "Stu" }]);
    h.db.docs.set(`${C}/users/u1`, { uid: "u1", role: "HOD", isActive: true });
    expect(await impact("faculty", "f1")).toMatchObject({ blocked: [], loginsOff: 0, loginsKept: 1 });
  });

  it("gives an HOD nothing about another department's record", async () => {
    h.db.docs.set(`${C}/facultyMembers/f1`, { ...faculty, department: "ECE" });
    h.session = { collegeId: "c1", uid: "hod1", role: "HOD" };
    expect((await impact("faculty", "f1")).blocked).toEqual([{ id: "f1", name: "f1", reason: "Outside your department" }]);
  });
});

describe("hidden by the Super Admin", () => {
  it("refuses that role and no other", async () => {
    h.db.docs.set(`${C}/settings/navVisibility`, { hiddenItems: { PRINCIPAL: ["feature:permanent-deletion"] } });
    expect((await del("faculty", ["f1"])).status).toBe(403);
    expect((await GET(new Request("http://localhost/x?view=people&kind=faculty"))).status).toBe(403);
    expect(h.db.get(`${C}/facultyMembers/f1`)).toBeDefined();
    h.session = { collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" };
    expect((await del("faculty", ["f1"])).status).toBe(200);
  });
});

describe("refusals", () => {
  it("needs a reason and the typed word", async () => {
    expect((await send(POST, { kind: "faculty", ids: ["f1"], confirm: "DELETE" })).status).toBe(400);
    expect((await send(POST, { kind: "faculty", ids: ["f1"], reason: "x" })).status).toBe(400);
  });

  it("an HOD cannot delete outside their department", async () => {
    h.db.docs.set(`${C}/facultyMembers/f1`, { ...faculty, department: "ECE" });
    h.session = { collegeId: "c1", uid: "hod1", role: "HOD" };
    expect((await (await del("faculty", ["f1"])).json()).failed[0].reason).toBe("Outside your department");
    expect(h.db.get(`${C}/facultyMembers/f1`)).toBeDefined();
  });

  it.each([
    ["class in-charge", `${C}/sections/x`, { name: "B", department: "CSE", facultyInchargeUid: "f1" }],
    ["a post", `${C}/roleSeats/x`, { holderUid: "u1", label: "HOD CSE" }],
    ["HOD of a department", `${C}/departments/d`, { name: "CSE", hodUid: "u1" }],
    ["a timetable period", `${C}/timetableSlots/t`, { facultyId: "f1" }],
    ["a forum", `${C}/cells/x`, { headUid: "u1", name: "Forum" }],
  ])("blocks a Main college while linked: %s; a Test college may override", async (_n, path, data) => {
    h.db.docs.set(path, data);
    expect((await (await del("faculty", ["f1"], { overrideBlockers: true })).json()).deleted).toEqual([]);
    h.db.docs.set(C, { name: "College", collegeCategory: "TEST" });
    expect((await (await del("faculty", ["f1"])).json()).failed[0].canOverride).toBe(true);
    expect((await (await del("faculty", ["f1"], { overrideBlockers: true })).json()).deleted).toEqual(["f1"]);
  });

  it("a book out blocks a student", async () => {
    h.db.docs.set(`${C}/bookLoans/l`, { studentId: "st1", status: "ACTIVE" });
    expect((await (await del("student", ["st1"])).json()).deleted).toEqual([]);
  });

  it("a record linked to an HOD login keeps that login", async () => {
    h.db.docs.set(`${C}/users/u1`, { uid: "u1", role: "HOD", isActive: true });
    await del("faculty", ["f1"]);
    expect(h.auth.users.get("u1")!.disabled).toBe(false);
    expect(h.db.get(`${C}/users/u1`)!.isActive).toBe(true);
  });

  it("faculty logins are not allowed", async () => {
    h.session = { collegeId: "c1", uid: "u9", role: "PANEL_MEMBER" };
    expect((await del("student", ["st1"])).status).toBe(401);
  });
});
