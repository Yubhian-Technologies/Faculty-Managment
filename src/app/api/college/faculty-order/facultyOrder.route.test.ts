import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Arrange Order: an HOD arranges their own department (or a sub-department); the Principal / Vice Principal any department.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: { collegeId: "c1", uid: "u1", role: "HOD" } as { collegeId: string; uid: string; role: string },
  hodOwns: ["CSE"] as string[],
  audit: [] as { action: string; details: { byRole?: string; reset?: boolean } }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.session.role)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({}),
  canHodManageFacultyDepartment: (_scope: unknown, name: string) => h.hodOwns.includes(name),
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async (_db: unknown, _c: string, entry: { action: string; details: { byRole?: string; reset?: boolean } }) => { h.audit.push(entry); } }));

import { PUT } from "./route";

const C = "colleges/c1";
const put = (body: unknown) => PUT(new Request("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const stored = (dept: string) => (h.db.get(`${C}/facultyOrders/${dept}`) as { order?: string[] } | undefined)?.order;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.session = { collegeId: "c1", uid: "u1", role: "HOD" };
  h.hodOwns = ["CSE"];
  h.audit = [];
  h.db = new FakeFirestore({
    [`${C}/departments/cse`]: { name: "CSE" },
    [`${C}/departments/ece`]: { name: "ECE" },
    [`${C}/facultyMembers/a`]: { department: "CSE" },
    [`${C}/facultyMembers/b`]: { department: "CSE" },
    [`${C}/facultyMembers/c`]: { department: "CSE" },
    [`${C}/facultyMembers/x`]: { department: "ECE" },
    [`${C}/facultyMembers/y`]: { department: "ECE" },
  });
});

describe("faculty-order PUT", () => {
  it("an HOD arranges their own department, and only people of that department are kept", async () => {
    const res = await put({ departmentId: "cse", order: ["c", "a", "x", "b"] });
    expect(res.status).toBe(200);
    expect(stored("cse")).toEqual(["c", "a", "b"]);
    expect(h.audit[0]).toMatchObject({ action: "FACULTY_ORDER_CHANGED", details: { byRole: "HOD" } });
  });

  it("an HOD cannot arrange another department", async () => {
    const res = await put({ departmentId: "ece", order: ["y", "x"] });
    expect(res.status).toBe(403);
    expect(stored("ece")).toBeUndefined();
  });

  it("the Principal arranges any department of the college", async () => {
    h.session = { collegeId: "c1", uid: "p1", role: "PRINCIPAL" };
    expect((await put({ departmentId: "ece", order: ["y", "x"] })).status).toBe(200);
    expect(stored("ece")).toEqual(["y", "x"]);
    expect((await put({ departmentId: "cse", order: ["b", "c", "a"] })).status).toBe(200);
    expect(stored("cse")).toEqual(["b", "c", "a"]);
    expect(h.audit[0].details.byRole).toBe("PRINCIPAL");
  });

  it("the Vice Principal can too; an empty order resets the department to the default", async () => {
    h.session = { collegeId: "c1", uid: "vp1", role: "VICE_PRINCIPAL" };
    await put({ departmentId: "cse", order: ["b", "a"] });
    expect(stored("cse")).toEqual(["b", "a"]);
    const reset = await put({ departmentId: "cse", order: [] });
    expect(reset.status).toBe(200);
    expect(h.db.get(`${C}/facultyOrders/cse`)).toBeUndefined();
    expect(h.audit[1].details.reset).toBe(true);
  });

  it("refuses an unknown department, a missing one, and anyone who is not HOD / Principal / VP", async () => {
    h.session = { collegeId: "c1", uid: "p1", role: "PRINCIPAL" };
    expect((await put({ departmentId: "nope", order: ["a"] })).status).toBe(403);
    expect((await put({ order: ["a"] })).status).toBe(400);
    h.session = { collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" };
    expect((await put({ departmentId: "cse", order: ["a"] })).status).toBe(401);
    expect(stored("cse")).toBeUndefined();
  });
});
