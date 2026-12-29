import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Supporting Staff sign in with their Mobile No (required, unique across all staff of all colleges); Employee ID and
// College Email are optional. Covers add, import, edit, self-edit, Create Login and the sign-in itself. In-memory fakes.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  auth: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeAuth & { createCustomToken?: (uid: string) => Promise<string> },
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
  verifyPassword: async (email: string, password: string) => {
    const u = [...h.auth.users.values()].find((x) => x.email === email);
    if (!u) return "INVALID";
    if (u.disabled) return "USER_DISABLED";
    return u.password === password ? "ok" : "INVALID";
  },
}));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["CSE"], departmentName: "CSE" }),
  canHodManageFacultyDepartment: () => true,
  facultyManageableDepartmentNames: () => ["CSE"],
}));
vi.mock("@/lib/designations/validate", () => ({
  resolveDesignation: async (_db: unknown, _c: string, _cat: string, designation: string) => ({ name: designation }),
  // No designation is limited to Employee Categories here (the default for every catalog entry).
  fetchDesignationCategories: async () => new Map<string, string[]>(),
  fetchActiveDesignationNames: async () => ["CLERK"],
  matchDesignation: (raw: string) => ({ name: raw.trim().toUpperCase() }),
}));
vi.mock("@/lib/roles/loginSync", () => ({ syncLinkedLoginName: async () => {} }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));

import { POST } from "./route";
import { PATCH } from "./[id]/route";
import { PATCH as PATCH_ME } from "./me/route";
import { POST as CREATE_LOGIN } from "./[id]/login/route";
import { POST as IMPORT } from "./import/route";
import { POST as SIGN_IN } from "@/app/api/auth/employee-login/route";
import { staffLoginEmailFor } from "@/lib/supportingStaff/staffLoginIdentity";

const C = "colleges/c1";
const json = (b: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const body = (over: Record<string, unknown> = {}) => ({
  password: "longenough1", mobileNo: "9876543210", legalName: "A ATTENDER",
  gender: "MALE", dateOfBirth: "1990-01-01", aadharNo: "123412341234", panNo: "ABCDE1234F",
  staffCategory: "NON_TECHNICAL", employeeCategory: "REGULAR", designation: "CLERK", highestQualification: "SSC", joiningDate: "2024-06-01", ...over,
});
const add = (b: unknown) => POST(new Request("http://localhost/x", json(b)));
const patch = (id: string, b: unknown) =>
  PATCH(new Request("http://localhost/x", { ...json(b), method: "PATCH" }), { params: Promise.resolve({ id }) });
let ipSeq = 0;
const signIn = (username: string, password: string) =>
  SIGN_IN(new Request("http://localhost/x", { ...json({ employeeId: username, password }), headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${++ipSeq % 250}` } }));
const staffDocs = () => [...h.db.docs.keys()].filter((k) => /^colleges\/[^/]+\/supportingStaff\/[^/]+$/.test(k));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.auth = new FakeAuth();
  h.auth.createCustomToken = async (uid: string) => `token:${uid}`;
  h.session = { collegeId: "c1", uid: "office1", role: "COLLEGE_OFFICE" };
  h.db = new FakeFirestore({});
});

describe("Add staff with only a Mobile No", () => {
  it("creates the login with no Employee ID and no College Email; the number is claimed", async () => {
    const res = await add(body());
    expect(res.status).toBe(201);
    const { id, uid } = await res.json();
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ employeeId: "", collegeEmail: "", mobileNo: "9876543210", userUid: uid });
    expect(h.auth.users.get(uid)?.email).toBe(staffLoginEmailFor(id));
    expect(h.db.get(`${C}/users/${uid}`)).toMatchObject({ role: "COLLEGE_STAFF", email: staffLoginEmailFor(id) });
    expect(h.db.get("staffMobileKeys/9876543210")).toMatchObject({ staffId: id, collegeId: "c1" });
  });

  it("refuses a number another staff member holds - in this college or another - before any login is made", async () => {
    expect((await add(body())).status).toBe(201);
    const same = await add(body({ mobileNo: "+91 98765-43210", legalName: "B" }));
    expect(same.status).toBe(409);
    expect((await same.json()).error).toMatch(/already used by another staff member/);

    h.session = { collegeId: "c2", uid: "office2", role: "COLLEGE_OFFICE" };
    const other = await add(body({ legalName: "C" }));
    expect(other.status).toBe(409);
    expect((await other.json()).error).toMatch(/staff member of another college/);
    expect(h.auth.users.size).toBe(1);
    expect(staffDocs()).toHaveLength(1);
  });

  it("refuses a same-college record saved before the claims existed", async () => {
    h.db.docs.set(`${C}/supportingStaff/old`, { mobileNo: "9876543210", legalName: "OLD ONE" });
    expect((await add(body())).status).toBe(409);
    expect(h.auth.users.size).toBe(0);
  });

  it("a failed write gives the number back so the retry works", async () => {
    const realBatch = h.db.batch.bind(h.db);
    h.db.batch = () => ({ set() { return this; }, update() { return this; }, commit: async () => { throw new Error("commit failed"); } }) as never;
    expect((await add(body())).status).toBe(500);
    expect(h.db.get("staffMobileKeys/9876543210")).toBeUndefined();
    h.db.batch = realBatch;
    expect((await add(body())).status).toBe(201);
  });

  it("still checks an Employee ID / College Email that is given", async () => {
    expect((await add(body({ collegeEmail: "nope" }))).status).toBe(400);
    expect((await add(body({ mobileNo: "" }))).status).toBe(400);
    const res = await add(body({ employeeId: "S-7", collegeEmail: "Att@Vit.edu" }));
    expect(res.status).toBe(201);
    const { id, uid } = await res.json();
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ employeeId: "S-7", collegeEmail: "att@vit.edu" });
    expect(h.auth.users.get(uid)?.email).toBe("att@vit.edu");
  });
});

describe("Sign in", () => {
  async function addStaff(over: Record<string, unknown> = {}) {
    const res = await add(body(over));
    expect(res.status).toBe(201);
    return (await res.json()) as { id: string; uid: string };
  }

  it("with the Mobile No, typed any way", async () => {
    const { uid } = await addStaff();
    for (const typed of ["9876543210", "+91 98765 43210", "098765-43210"]) {
      const res = await signIn(typed, "longenough1");
      expect(res.status).toBe(200);
      expect((await res.json()).customToken).toBe(`token:${uid}`);
    }
  });

  it("with the staff Employee ID, and with the College Email's login", async () => {
    const { uid } = await addStaff({ employeeId: "VWU0042", collegeEmail: "a@vwu.edu" });
    const res = await signIn("vwu0042", "longenough1");
    expect(res.status).toBe(200);
    expect((await res.json()).customToken).toBe(`token:${uid}`);
    expect(h.auth.users.get(uid)?.email).toBe("a@vwu.edu");
  });

  it("with the Employee ID when the person has no College Email (placeholder login)", async () => {
    const { id, uid } = await addStaff({ employeeId: "SVECW0156" });
    expect(h.auth.users.get(uid)?.email).toBe(staffLoginEmailFor(id));
    const res = await signIn("SVECW0156", "longenough1");
    expect(res.status).toBe(200);
    expect((await res.json()).customToken).toBe(`token:${uid}`);
    expect((await signIn("SVECW0156", "wrongpass1")).status).toBe(401);
  });

  it("with the Employee ID even before the cross-college index is deployed", async () => {
    const { uid } = await addStaff({ employeeId: "SVECW0156" });
    // Only the staff group is missing its index (the faculty one is already deployed).
    const realGroup = h.db.collectionGroup.bind(h.db);
    h.db.collectionGroup = ((name: string) => {
      if (name === "supportingStaff") throw new Error("9 FAILED_PRECONDITION: The query requires a COLLECTION_GROUP_ASC index");
      return realGroup(name);
    }) as never;
    const realCollection = h.db.collection.bind(h.db);
    h.db.collection = ((name: string) => {
      const c = realCollection(name) as unknown as Record<string, unknown>;
      return name === "colleges" ? { ...c, listDocuments: async () => [h.db.doc("colleges/c1")] } : c;
    }) as never;
    const res = await signIn("svecw0156", "longenough1");
    expect(res.status).toBe(200);
    expect((await res.json()).customToken).toBe(`token:${uid}`);
  });

  it("refuses a wrong password and an unknown number with the same answer", async () => {
    await addStaff();
    expect((await signIn("9876543210", "wrongpass1")).status).toBe(401);
    expect((await signIn("9123456780", "longenough1")).status).toBe(401);
  });

  it("follows a changed number: the new one signs in, the old one no longer does", async () => {
    const { id, uid } = await addStaff();
    expect((await patch(id, { mobileNo: "9000000001" })).status).toBe(200);
    expect((await signIn("9876543210", "longenough1")).status).toBe(401);
    const res = await signIn("9000000001", "longenough1");
    expect((await res.json()).customToken).toBe(`token:${uid}`);
    // The old number is free again.
    expect((await add(body({ legalName: "NEW PERSON" }))).status).toBe(201);
  });

  it("a deleted staff member's number does not sign in", async () => {
    const { id } = await addStaff();
    h.db.docs.delete(`${C}/supportingStaff/${id}`);
    expect((await signIn("9876543210", "longenough1")).status).toBe(401);
  });
});

describe("Edit staff", () => {
  it("refuses a number another staff member holds and writes nothing", async () => {
    const a = await (await add(body())).json();
    const b = await (await add(body({ mobileNo: "9000000002", legalName: "B" }))).json();
    const before = h.db.get(`${C}/supportingStaff/${b.id}`);
    expect((await patch(b.id, { mobileNo: "9876543210", highestQualification: "B.Com" })).status).toBe(409);
    expect(h.db.get(`${C}/supportingStaff/${b.id}`)).toEqual(before);
    expect(h.db.get("staffMobileKeys/9876543210")).toMatchObject({ staffId: a.id });
  });

  it("can't clear the number, and can't add a College Email to a login made without one", async () => {
    const { id } = await (await add(body())).json();
    expect((await patch(id, { mobileNo: "" })).status).toBe(400);
    expect((await patch(id, { collegeEmail: "late@vit.edu" })).status).toBe(409);
    // Sent back blank, unchanged: saves.
    expect((await patch(id, { collegeEmail: "", highestQualification: "ITI" })).status).toBe(200);
  });

  it("an older record without an Employee ID stays saveable", async () => {
    h.db.docs.set(`${C}/supportingStaff/s1`, { staffCategory: "NON_TECHNICAL", mobileNo: "9000000003", legalName: "X", employeeId: "" });
    expect((await patch("s1", { employeeId: "", highestQualification: "SSC" })).status).toBe(200);
  });
});

describe("A staff member editing their own profile", () => {
  it("cannot change their Mobile No (their username), but the same number sent back saves", async () => {
    const { id, uid } = await (await add(body())).json();
    h.session = { collegeId: "c1", uid, role: "COLLEGE_STAFF" };
    const me = (b: unknown) => PATCH_ME(new Request("http://localhost/x", { ...json(b), method: "PATCH" }));
    expect((await me({ mobileNo: "9000000009" })).status).toBe(403);
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ mobileNo: "9876543210" });
    expect((await me({ mobileNo: "+91 9876543210", highestQualification: "ITI" })).status).toBe(200);
    expect(h.db.get(`${C}/supportingStaff/${id}`)).toMatchObject({ mobileNo: "9876543210", highestQualification: "ITI" });
  });
});

describe("Create Login for an older record", () => {
  const createLogin = (id: string, b: unknown) => CREATE_LOGIN(new Request("http://localhost/x", json(b)), { params: Promise.resolve({ id }) });

  it("works without an email: synthetic sign-in address, number claimed, signs in by mobile", async () => {
    h.db.docs.set(`${C}/supportingStaff/s1`, { staffCategory: "NON_TECHNICAL", mobileNo: "9000000004", legalName: "OLD STAFF" });
    const res = await createLogin("s1", { password: "longenough1" });
    expect(res.status).toBe(201);
    const { uid } = await res.json();
    expect(h.auth.users.get(uid)?.email).toBe(staffLoginEmailFor("s1"));
    expect(h.db.get("staffMobileKeys/9000000004")).toMatchObject({ staffId: "s1" });
    expect((await signIn("9000000004", "longenough1")).status).toBe(200);
  });

  it("needs a valid, unshared Mobile No on the record", async () => {
    h.db.docs.set(`${C}/supportingStaff/s1`, { staffCategory: "NON_TECHNICAL", mobileNo: "", legalName: "NO NUMBER" });
    expect((await createLogin("s1", { password: "longenough1" })).status).toBe(400);
    h.db.docs.set(`${C}/supportingStaff/s2`, { staffCategory: "NON_TECHNICAL", mobileNo: "9000000005", legalName: "A" });
    h.db.docs.set(`${C}/supportingStaff/s3`, { staffCategory: "NON_TECHNICAL", mobileNo: "9000000005", legalName: "B" });
    expect((await createLogin("s3", { password: "longenough1" })).status).toBe(409);
    expect(h.auth.users.size).toBe(0);
  });
});

describe("Import", () => {
  const row = (over: Record<string, string> = {}) => ({
    departmentCode: "ADM", legalName: "R ONE", password: "longenough1", mobileNo: "9111111111", designation: "Clerk",
    highestQualification: "SSC", joiningDate: "2024-06-01", gender: "Male", dateOfBirth: "1990-01-01",
    aadharNo: "123412341234", panNo: "ABCDE1234F", ...over,
  });
  const runImport = (records: unknown[]) => IMPORT(new Request("http://localhost/x", json({ records })));
  beforeEach(() => { h.db.docs.set(`${C}/departments/d1`, { name: "ADMIN", code: "ADM" }); });

  it("imports rows without Employee ID / College Email, refusing repeated and taken numbers", async () => {
    await add(body({ mobileNo: "9333333333", legalName: "EXISTING" }));
    const res = await runImport([
      row(),
      row({ legalName: "R TWO", mobileNo: "91111 11111" }),
      row({ legalName: "R THREE", mobileNo: "9333333333" }),
      row({ legalName: "R FOUR", mobileNo: "9222222222", employeeId: "E-4", collegeEmail: "r4@vit.edu" }),
    ]);
    expect(res.status).toBe(201);
    const out = await res.json();
    expect(out.created).toBe(2);
    expect(out.failed.map((f: { row: number }) => f.row)).toEqual([3, 4]);
    expect(out.failed[0].error).toMatch(/repeated in this file/);
    expect(out.failed[1].error).toMatch(/already used by another staff member/);
    const imported = staffDocs().map((k) => h.db.get(k)!).filter((d) => d.legalName === "R ONE" || d.legalName === "R FOUR");
    expect(imported.find((d) => d.legalName === "R ONE")).toMatchObject({ employeeId: "", collegeEmail: "", mobileNo: "9111111111" });
    expect(imported.find((d) => d.legalName === "R FOUR")).toMatchObject({ employeeId: "E-4", collegeEmail: "r4@vit.edu" });
    expect((await signIn("9111111111", "longenough1")).status).toBe(200);
    expect((await signIn("E-4", "longenough1")).status).toBe(200);
  });
});
