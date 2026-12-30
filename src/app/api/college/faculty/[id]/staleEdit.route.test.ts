import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// An edit made on a stale copy is refused; a good save returns the new updatedAt and records what changed.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, audit: [] as unknown[] }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "PRINCIPAL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async (_db: unknown, _c: string, entry: unknown) => { h.audit.push(entry); } }));
vi.mock("@/lib/faculty/displayNameDirectory", () => ({ expireDisplayNames: () => {} }));

import { PATCH } from "./route";

const PATH = "colleges/c1/facultyMembers/f1";
const patch = (body: unknown) => PATCH(
  new Request("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: "f1" }) },
);

beforeEach(() => {
  h.audit = [];
  h.db = new FakeFirestore({
    [PATH]: { legalName: "A KUMAR", employeeId: "E1", mobileNo: "9000000000", department: "CSE", status: "ACTIVE", updatedAt: new Date("2026-01-01T00:00:00Z") },
  });
});

describe("faculty edit on a stale copy", () => {
  it("is refused with 409 and writes nothing", async () => {
    const res = await patch({ specialization: "AI", expectedUpdatedAt: "2025-12-31T00:00:00.000Z" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("changed by someone else");
    expect((h.db.get(PATH) as { specialization?: string }).specialization).toBeUndefined();
  });

  it("saves a current copy, returns the new updatedAt and audits from / to", async () => {
    const res = await patch({ mobileNo: "9111111111", expectedUpdatedAt: "2026-01-01T00:00:00.000Z" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { updatedAt?: unknown }).updatedAt).toBeTruthy();
    expect(h.audit[0]).toMatchObject({ details: { changes: { mobileNo: { from: "9000000000", to: "9111111111" } } } });
  });

  it("an editor that sends no updatedAt still saves", async () => {
    expect((await patch({ specialization: "AI" })).status).toBe(200);
  });
});
