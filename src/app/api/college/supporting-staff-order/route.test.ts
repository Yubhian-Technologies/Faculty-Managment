import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { stampStaffOrderRanks } from "@/lib/supportingStaff/staffOrder";

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: { collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.session.role)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));

import { PUT } from "./route";

const C = "colleges/c1";
const put = (body: unknown) => PUT(new Request("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const stored = () => (h.db.get(`${C}/settings/supportingStaffOrder`) as { departments?: Record<string, string[]> } | undefined)?.departments;

beforeEach(() => {
  h.session = { collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" };
  h.db = new FakeFirestore({
    [`${C}/supportingStaff/a`]: { department: "Library" },
    [`${C}/supportingStaff/b`]: { department: "Library" },
    [`${C}/supportingStaff/x`]: { department: "CSE" },
  });
});

describe("supporting-staff-order", () => {
  it("saves a department's order, keeping only its own people, and resets it", async () => {
    expect((await put({ department: "Library", order: ["b", "x", "a"] })).status).toBe(200);
    expect(stored()).toEqual({ Library: ["b", "a"] });
    expect((await put({ department: "Library", order: [] })).status).toBe(200);
    expect(stored()).toEqual({});
  });

  it("refuses other roles", async () => {
    h.session = { collegeId: "c1", uid: "s1", role: "PANEL_MEMBER" };
    expect((await put({ department: "Library", order: ["a"] })).status).toBe(401);
    expect(stored()).toBeUndefined();
  });

  it("ranks named people first and leaves other departments alone", () => {
    const rows: { id: string; department: string; orderRank?: number }[] = [
      { id: "a", department: "Library" }, { id: "b", department: "Library" }, { id: "new", department: "Library" }, { id: "x", department: "CSE" },
    ];
    stampStaffOrderRanks(rows, { Library: ["b", "a"] });
    expect(rows.map((r) => r.orderRank)).toEqual([1, 0, 2, undefined]);
  });
});
