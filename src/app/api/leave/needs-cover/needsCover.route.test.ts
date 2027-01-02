import { beforeEach, describe, expect, it, vi } from "vitest";

// Needs Cover list: who may see it, how far, and that only an approved leave / one waiting for the HOD can be assigned.

const h = vi.hoisted(() => ({
  role: "HOD", uid: "hod1", seen: null as unknown,
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.role)) throw new Error("UNAUTHORIZED");
    return { collegeId: "c1", uid: h.uid, role: h.role, realRole: h.role };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
vi.mock("@/lib/budget/departmentScope", () => ({ resolveHodDepartments: async () => ["ECE"] }));
vi.mock("@/lib/leave/needsCover", async (orig) => ({
  ...(await orig<typeof import("@/lib/leave/needsCover")>()),
  findNeedsCover: async (_db: unknown, _c: string, opts: unknown) => {
    h.seen = opts;
    const row = (id: string, status: string) => ({ id, uid: "u", employeeName: id, department: "ECE", leaveTypeCode: "CL", status, fromDate: "2026-12-31", toDate: "2026-12-31", periods: [{ date: "2026-12-31", periodNumber: 1, subjectName: "S" }] });
    return ["APPROVED", "PENDING_HOD", "PENDING_ACCEPTANCE", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"].map((s) => row(s.toLowerCase(), s));
  },
}));

import { GET } from "./route";

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
type Body = { canAssign: boolean; requests: { id: string; status: string; assignable: boolean }[] };

describe("GET /api/leave/needs-cover", () => {
  it("lets an HOD assign only an approved leave or one waiting for the HOD, scoped to their departments", async () => {
    h.role = "HOD";
    const body = (await (await GET()).json()) as Body;
    expect(body.canAssign).toBe(true);
    expect(body.requests.filter((r) => r.assignable).map((r) => r.status)).toEqual(["APPROVED", "PENDING_HOD"]);
    expect(body.requests).toHaveLength(6);
    expect(h.seen).toMatchObject({ departments: ["ECE"], exceptUid: "hod1" });
  });
  it("gives the Principal and Vice Principal the whole college", async () => {
    for (const role of ["PRINCIPAL", "VICE_PRINCIPAL"]) {
      h.role = role;
      const body = (await (await GET()).json()) as Body;
      expect(body.canAssign).toBe(true);
      expect(h.seen).toMatchObject({ departments: null });
    }
  });
  it("shows the College Office the whole college and offers no assignment on any row", async () => {
    h.role = "COLLEGE_OFFICE";
    const body = (await (await GET()).json()) as Body;
    expect(body.canAssign).toBe(false);
    expect(body.requests).toHaveLength(6);
    expect(body.requests.every((r) => r.assignable === false)).toBe(true);
    expect(h.seen).toMatchObject({ departments: null });
  });
  it("refuses everyone else", async () => {
    h.role = "PANEL_MEMBER";
    expect((await GET()).status).toBe(401);
  });
});
