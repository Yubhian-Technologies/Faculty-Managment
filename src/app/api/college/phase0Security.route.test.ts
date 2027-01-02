import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Security holes from the students / staff audit: C1 (a record's userUid chose which login was deleted), C2 (any
// faculty login read any student in full), C3 (the faculty list sent personal records to faculty and staff logins),
// H7 (an HOD with no department saw every supporting staff record). In-memory fakes only.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  auth: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeAuth,
  session: { collegeId: "c1", uid: "p1", role: "PRINCIPAL" },
  ownDepartments: ["CSE"] as string[],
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
  getHodDepartmentScope: async () => ({
    departmentName: h.ownDepartments[0], ownDepartmentNames: h.ownDepartments, childDepartmentNames: [], managedDepartmentNames: [],
  }),
  canHodManageFacultyDepartment: (_s: unknown, d: string) => h.ownDepartments.includes(d),
  facultyManageableDepartmentNames: () => h.ownDepartments,
  getDepartmentTreeNames: async (_db: unknown, _c: string, d: string) => [d],
}));

import { PATCH as patchFaculty } from "./faculty/[id]/route";
import { PATCH as patchStaff } from "./supporting-staff/[id]/route";
import { POST as permanentDelete } from "./permanent-deletion/route";
import { GET as listStaff } from "./supporting-staff/route";
import { GET as listFaculty } from "./faculty/route";
import { GET as getStudent } from "./students/[id]/route";

const C = "colleges/c1";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (body: unknown) => new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const bare = () => new Request("http://localhost/x");
// A Test college may delete over the links, so the login rule itself is what these tests see.
const remove = async (kind: "faculty" | "staff", id: string) => {
  h.db.docs.set(C, { collegeCategory: "TEST" });
  const res = await permanentDelete(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ kind, ids: [id], reason: "r", confirm: "DELETE", overrideBlockers: true }) }));
  expect((await res.json()).deleted).toEqual([id]);
};
const as = (role: string, uid: string) => { h.session = { collegeId: "c1", uid, role }; };
const addLogin = (uid: string, role: string) => {
  h.db.docs.set(`${C}/users/${uid}`, { uid, role, name: uid, department: "CSE" });
  h.db.docs.set(`systemUsers/${uid}`, { uid, role, collegeId: "c1" });
  h.auth.users.set(uid, { uid, email: `${uid}@x.in`, password: "p", disabled: false, customClaims: {} });
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.ownDepartments = ["CSE"];
  as("PRINCIPAL", "p1");
  h.auth = new FakeAuth();
  h.db = new FakeFirestore({
    [`${C}/facultyMembers/f1`]: { legalName: "A", userUid: "u1", department: "CSE", aadharNo: "1111", panNo: "PAN1", bankAccountNumber: "99", mobileNo: "9000000001", designation: "Professor", status: "ACTIVE", employeeId: "E1" },
    [`${C}/supportingStaff/s1`]: { legalName: "S", userUid: "u2", department: "CSE", staffCategory: "TECHNICAL", staffGroup: "DEPT" },
    [`${C}/students/st1`]: { name: "Stu", department: "ECE", year: 2, section: "A", aadharNo: "2222", mentorUid: "mentor1" },
  });
  addLogin("u1", "PANEL_MEMBER");
  addLogin("u2", "COLLEGE_STAFF");
  addLogin("boss", "PRINCIPAL");
  addLogin("mentor1", "PANEL_MEMBER");
  addLogin("other", "PANEL_MEMBER");
});

describe("C1: a record never decides which login dies", () => {
  it.each([
    ["faculty", patchFaculty, "facultyMembers/f1", "f1"],
    ["supporting staff", patchStaff, "supportingStaff/s1", "s1"],
  ] as const)("editing a %s record cannot re-point its login", async (_n, patch, path, id) => {
    as("HOD", "hod1"); // Department staff are the HOD's to edit
    const before = h.db.get(`${C}/${path}`)!.userUid;
    expect((await patch(json({ userUid: "boss" }), params(id))).status).toBe(200);
    expect(h.db.get(`${C}/${path}`)!.userUid).toBe(before);
  });

  it.each([
    ["faculty", "faculty", "facultyMembers/f1", "f1"],
    ["supporting staff", "staff", "supportingStaff/s1", "s1"],
  ] as const)("deleting a %s record linked to a Principal's login leaves that login alone", async (_n, kind, path, id) => {
    as("HOD", "hod1");
    h.db.docs.set(`${C}/${path}`, { ...h.db.get(`${C}/${path}`)!, userUid: "boss" });
    await remove(kind, id);
    expect(h.db.get(`${C}/${path}`)).toBeUndefined();
    expect(h.db.get(`${C}/users/boss`)).toBeDefined();
    expect(h.db.get("systemUsers/boss")).toBeDefined();
    expect(h.auth.users.has("boss")).toBe(true);
  });

  it.each([
    ["a seat holder", () => h.db.docs.set(`${C}/roleSeats/x`, { role: "HOD", holderUid: "u1" })],
    ["a department's HOD", () => h.db.docs.set(`${C}/departments/d`, { name: "CSE", hodUid: "u1" })],
    ["shared with another record", () => h.db.docs.set(`${C}/supportingStaff/s9`, { userUid: "u1" })],
    ["a login of another college", () => h.db.docs.set("systemUsers/u1", { uid: "u1", role: "PANEL_MEMBER", collegeId: "c2" })],
  ])("keeps the login when it is %s", async (_n, arrange) => {
    arrange();
    await remove("faculty", "f1");
    expect(h.auth.users.get("u1")!.disabled).toBe(false);
    expect(h.db.get(`${C}/users/u1`)).toBeDefined();
  });

  it("switches off a plain faculty login", async () => {
    await remove("faculty", "f1");
    expect(h.auth.users.get("u1")!.disabled).toBe(true);
    expect(h.db.get(`${C}/users/u1`)!.isActive).toBe(false);
  });
});

describe("C2: a faculty login reads only its own students", () => {
  it("refuses a student they neither counsel nor are in charge of", async () => {
    as("PANEL_MEMBER", "other");
    expect((await getStudent(bare(), params("st1"))).status).toBe(403);
  });
  it("gives the counsellor the record without the sensitive identifiers", async () => {
    as("PANEL_MEMBER", "mentor1");
    const res = await getStudent(bare(), params("st1"));
    expect(res.status).toBe(200);
    const { student } = await res.json();
    expect(student.name).toBe("Stu");
    expect(student).not.toHaveProperty("aadharNo");
  });
  it("leaves the Principal's view whole", async () => {
    const { student } = await (await getStudent(bare(), params("st1"))).json();
    expect(student.aadharNo).toBe("2222");
  });
});

describe("C3: the faculty list is trimmed for pickers", () => {
  const row = async () => (await (await listFaculty(bare())).json()).faculty[0];
  it.each(["PANEL_MEMBER", "COLLEGE_STAFF"])("%s gets no personal identifiers", async (role) => {
    as(role, "other");
    const f = await row();
    expect(f).toMatchObject({ id: "f1", userUid: "u1", legalName: "A", department: "CSE", designation: "Professor", status: "ACTIVE", employeeId: "E1" });
    for (const key of ["aadharNo", "panNo", "bankAccountNumber", "mobileNo"]) expect(f).not.toHaveProperty(key);
  });
  it.each(["PRINCIPAL", "COLLEGE_OFFICE", "HOD"])("%s keeps the full record", async (role) => {
    as(role, "p1");
    expect((await row()).aadharNo).toBe("1111");
  });
});

describe("H7: an HOD with no department sees no supporting staff", () => {
  it("returns an empty list", async () => {
    h.ownDepartments = [];
    as("HOD", "hod1");
    expect((await (await listStaff(bare())).json()).staff).toEqual([]);
  });
});
