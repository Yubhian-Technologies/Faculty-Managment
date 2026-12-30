import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// F2 + F6 on the supporting-staff create route. In-memory fakes only.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  auth: null as unknown as FakeAuth,
  session: null as null | { collegeId: string; uid: string; role: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!h.session || (roles.length && !roles.includes(h.session.role))) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => h.auth }));
vi.mock("@/lib/firebase/authRest", () => ({
  createFirebaseUser: async (email: string, password: string, displayName: string) =>
    (await h.auth.createUser({ email, password, displayName })).uid,
}));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["CSE"] }),
  canHodManageFacultyDepartment: () => true,
}));
vi.mock("@/lib/designations/validate", () => ({
  resolveDesignation: async (_db: unknown, _c: string, _cat: string, designation: string) => ({ name: designation }),
  // No designation is limited to Employee Categories here (the default for every catalog entry).
  fetchDesignationCategories: async () => new Map<string, string[]>(),
}));

import { POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const body = (over: Record<string, unknown> = {}) => ({
  employeeId: "S-100", collegeEmail: "clerk@vit.edu", password: "longenough1", mobileNo: "9999999999", legalName: "A CLERK",
  gender: "MALE", dateOfBirth: "1990-01-01", aadharNo: "123412341234", panNo: "ABCDE1234F",
  staffCategory: "NON_TECHNICAL", employeeCategory: "REGULAR", designation: "CLERK", highestQualification: "B.Com", joiningDate: "2024-06-01", ...over,
});
const post = (b: unknown) => POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.auth = new FakeAuth();
  h.session = { collegeId: "c1", uid: "office1", role: "COLLEGE_OFFICE" };
  h.db = new FakeFirestore({});
});

const staffDocs = () => [...h.db.docs.keys()].filter((k) => /^colleges\/c1\/supportingStaff\/[^/]+$/.test(k));

describe("POST /supporting-staff", () => {
  it("creates login, profile, role mapping and staff record together", async () => {
    const res = await post(body());
    expect(res.status).toBe(201);
    const { id, uid } = await res.json();
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ employeeId: "S-100", userUid: uid, legalName: "A CLERK" });
    expect(h.db.get(`${C}/users/${uid}`)).toMatchObject({ role: "COLLEGE_STAFF" });
    expect(h.db.get(`systemUsers/${uid}`)).toMatchObject({ role: "COLLEGE_STAFF", collegeId: "c1" });
  });

  it("a failed write removes the Auth user and creates no documents; the retry works (F2)", async () => {
    const realBatch = h.db.batch.bind(h.db);
    h.db.batch = () => ({ set() { return this; }, commit: async () => { throw new Error("commit failed"); } }) as never;
    expect((await post(body())).status).toBe(500);
    expect(h.auth.users.size).toBe(0);
    expect(staffDocs()).toHaveLength(0);

    h.db.batch = realBatch;
    expect((await post(body())).status).toBe(201);
    expect(h.auth.users.size).toBe(1);
  });

  it("an employee ID held by a faculty member in ANY college is refused before any login is created (F6)", async () => {
    h.db.docs.set("colleges/other/facultyMembers/f1", { employeeId: "S-100" });
    const res = await post(body());
    expect(res.status).toBe(409);
    expect(h.auth.users.size).toBe(0);
    expect(staffDocs()).toHaveLength(0);
  });

  it("an employee ID held by another staff member of this college is refused, but another college's staff ID does not clash (F6)", async () => {
    h.db.docs.set(`${C}/supportingStaff/x`, { employeeId: "S-100" });
    expect((await post(body())).status).toBe(409);
    h.db.docs.delete(`${C}/supportingStaff/x`);
    h.db.docs.set("colleges/other/supportingStaff/y", { employeeId: "S-100" });
    expect((await post(body())).status).toBe(201);
  });

  it("an in-use email is a 409 that leaves the other account untouched", async () => {
    h.db.docs.set("systemUsers/owner", { role: "HOD" });
    h.auth.users.set("owner", { uid: "owner", email: "clerk@vit.edu", password: "theirs", disabled: false, customClaims: {} });
    expect((await post(body())).status).toBe(409);
    expect(h.auth.users.get("owner")?.password).toBe("theirs");
    expect(staffDocs()).toHaveLength(0);
  });

  it("required fields and role gates still apply", async () => {
    expect((await post(body({ mobileNo: "" }))).status).toBe(400);
    expect((await post(body({ panNo: "" }))).status).toBe(400);
    h.session = { collegeId: "c1", uid: "x", role: "PANEL_MEMBER" };
    expect((await post(body())).status).toBe(401);
    expect(h.auth.users.size).toBe(0);
  });

  it.each([
    ["syntax: PAN", { panNo: "ABC123" }],
    ["syntax: mobile", { mobileNo: "12345" }],
    ["syntax: college email", { collegeEmail: "clerk" }],
    ["short password", { password: "short" }],
    ["type: name as a number", { legalName: 42 }],
    ["type: phones not a list", { additionalPhoneNumbers: "9999999999" }],
    ["meaning: impossible date", { dateOfBirth: "1990-02-30" }],
    ["meaning: born in the future", { dateOfBirth: "2999-01-01" }],
    ["cross-field: under 18 on joining", { dateOfBirth: "2010-01-01" }],
    ["unknown staff category", { staffCategory: "OTHER" }],
    ["missing employee category", { employeeCategory: undefined }],
    ["blank employee category", { employeeCategory: "" }],
    ["unknown employee category", { employeeCategory: "CONTRACT" }],
  ])("refuses bad input before any login is created (%s)", async (_name, over) => {
    expect((await post(body(over))).status).toBe(400);
    expect(h.auth.users.size).toBe(0);
    expect(staffDocs()).toHaveLength(0);
  });

  it.each(["REGULAR", "VOUCHER"])("stores the Employee Category (%s)", async (employeeCategory) => {
    const res = await post(body({ employeeCategory }));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ employeeCategory });
  });

  it("normalizes input before saving", async () => {
    const res = await post(body({ collegeEmail: " Clerk@VIT.edu ", mobileNo: "+91 99999-99999", panNo: "abcde1234f", aadharNo: "1234 1234 1234", numberOfChildren: "2" }));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({
      collegeEmail: "clerk@vit.edu", mobileNo: "9999999999", panNo: "ABCDE1234F", aadharNo: "123412341234", numberOfChildren: 2,
    });
  });
});

describe("PATCH /supporting-staff/[id]", () => {
  // An older record: its PAN and mobile would not pass today's rules.
  const old = { staffCategory: "NON_TECHNICAL", legalName: "A CLERK", panNo: "OLD", mobileNo: "123", gender: "Male", dateOfBirth: new Date("1990-01-01"), joiningDate: new Date("2020-06-01") };
  const patch = (b: unknown) =>
    PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), { params: Promise.resolve({ id: "s1" }) });
  beforeEach(() => { h.db.docs.set(`${C}/supportingStaff/s1`, { ...old }); });

  it("refuses a changed College Email once a login exists, and ignores the same one sent back", async () => {
    const linked = { ...old, userUid: "u1", collegeEmail: "clerk@vit.edu" };
    h.db.docs.set(`${C}/supportingStaff/s1`, { ...linked });
    expect((await patch({ collegeEmail: "other@vit.edu", highestQualification: "B.Com" })).status).toBe(409);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toEqual(linked);
    expect((await patch({ collegeEmail: " Clerk@VIT.edu ", highestQualification: "B.Com" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ collegeEmail: "clerk@vit.edu", highestQualification: "B.Com" });
  });

  it("saves when the imperfect values are sent back unchanged", async () => {
    const res = await patch({ panNo: "OLD", mobileNo: "123", dateOfBirth: "1990-01-01", joiningDate: "2020-06-01", highestQualification: "B.Com" });
    expect(res.status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ highestQualification: "B.Com", mobileNo: "123" });
  });

  it("sets the Employee Category on an older record that has none, and changes it later", async () => {
    expect((await patch({ employeeCategory: "VOUCHER" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ employeeCategory: "VOUCHER" });
    expect((await patch({ employeeCategory: "REGULAR" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ employeeCategory: "REGULAR" });
  });

  it("refuses an unknown or blanked Employee Category and keeps the stored one", async () => {
    h.db.docs.set(`${C}/supportingStaff/s1`, { ...old, employeeCategory: "REGULAR" });
    expect((await patch({ employeeCategory: "CONTRACT" })).status).toBe(400);
    expect((await patch({ employeeCategory: "" })).status).toBe(400);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ employeeCategory: "REGULAR" });
  });

  it("an edit that never mentions the category leaves it alone", async () => {
    h.db.docs.set(`${C}/supportingStaff/s1`, { ...old, employeeCategory: "VOUCHER" });
    expect((await patch({ highestQualification: "B.Com" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ employeeCategory: "VOUCHER", highestQualification: "B.Com" });
  });

  it("cleans a changed value before saving", async () => {
    expect((await patch({ mobileNo: "+91 99999-99999", panNo: "abcde1234f" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toMatchObject({ mobileNo: "9999999999", panNo: "ABCDE1234F" });
  });

  it.each([
    ["syntax", { mobileNo: "456" }],
    ["type", { legalName: 42 }],
    ["type of a free-text field", { bankName: 7 }],
    ["status", { status: "GONE" }],
    ["blanked required field", { legalName: "" }],
    ["born in the future", { dateOfBirth: "2999-01-01" }],
    ["under 18 against the stored joining date", { dateOfBirth: "2010-01-01" }],
    ["joining before 18 against the stored birth date", { joiningDate: "2000-01-01" }],
  ])("refuses a bad change and writes nothing (%s)", async (_name, over) => {
    expect((await patch(over)).status).toBe(400);
    expect(h.db.get(`${C}/supportingStaff/s1`)).toEqual(old);
  });
});
