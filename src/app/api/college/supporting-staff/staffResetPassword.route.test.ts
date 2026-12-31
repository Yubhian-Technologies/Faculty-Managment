import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  updateUser: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
  revoke: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
  role: "COLLEGE_OFFICE",
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.role)) throw new Error("UNAUTHORIZED");
    return { collegeId: "c1", uid: "office1", role: h.role };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => h.db,
  getAdminAuth: async () => ({ updateUser: h.updateUser, revokeRefreshTokens: h.revoke }),
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => true }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({}),
  canHodManageFacultyDepartment: (_scope: unknown, department: string) => department === "CSE",
}));
vi.mock("@/lib/audit/actorOf", () => ({ actorOf: async () => ({ name: "Office" }) }));

import { POST } from "./[id]/reset-password/route";

const C = "colleges/c1";
const reset = (id: string, password = "longenough1") =>
  POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  h.role = "COLLEGE_OFFICE";
  h.updateUser = vi.fn(async () => undefined);
  h.revoke = vi.fn(async () => undefined);
  h.db = new FakeFirestore({
    [`${C}/supportingStaff/office`]: { staffGroup: "COLLEGE", userUid: "u1", legalName: "A" },
    [`${C}/supportingStaff/dept`]: { staffGroup: "DEPT", department: "CSE", userUid: "u2", legalName: "B" },
    [`${C}/supportingStaff/otherdept`]: { staffGroup: "DEPT", department: "ECE", userUid: "u3", legalName: "D" },
    [`${C}/users/u3`]: { role: "COLLEGE_STAFF" },
    [`${C}/supportingStaff/nologin`]: { staffGroup: "COLLEGE", legalName: "C" },
    [`${C}/users/u1`]: { role: "COLLEGE_STAFF" },
    [`${C}/users/u2`]: { role: "COLLEGE_STAFF" },
  });
});

describe("College Office resets a Supporting Staff password", () => {
  it("sets the password and signs the person out", async () => {
    expect((await reset("office")).status).toBe(200);
    expect(h.updateUser).toHaveBeenCalledWith("u1", { password: "longenough1" });
    expect(h.revoke).toHaveBeenCalledWith("u1");
    expect(h.db.get(`${C}/users/u1`)).toHaveProperty("sessionsValidAfter");
  });

  it.each([["missing", 404], ["nologin", 409]])("refuses %s with %i", async (id, status) => {
    expect((await reset(id)).status).toBe(status);
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("refuses a short password", async () => {
    expect((await reset("office", "short")).status).toBe(400);
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("refuses a login with a higher role or an active role seat", async () => {
    h.db.docs.set(`${C}/users/u1`, { role: "PRINCIPAL" });
    expect((await reset("office")).status).toBe(403);
    h.db.docs.set(`${C}/users/u1`, { role: "COLLEGE_STAFF" });
    h.db.docs.set(`${C}/roleSeats/s1`, { holderUid: "u1", isActive: true });
    expect((await reset("office")).status).toBe(403);
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("may reset Department staff too", async () => {
    expect((await reset("dept")).status).toBe(200);
    expect(h.updateUser).toHaveBeenCalledWith("u2", { password: "longenough1" });
  });

  it("lets the HOD reset only Department staff of their own departments", async () => {
    h.role = "HOD";
    expect((await reset("dept")).status).toBe(200);
    expect((await reset("otherdept")).status).toBe(404);
    expect((await reset("office")).status).toBe(404);
    expect(h.updateUser).toHaveBeenCalledTimes(1);
  });

  it("refuses other roles", async () => {
    h.role = "PRINCIPAL";
    expect((await reset("office")).status).toBe(401);
  });
});
