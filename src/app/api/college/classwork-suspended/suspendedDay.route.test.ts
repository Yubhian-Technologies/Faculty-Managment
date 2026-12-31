import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  role: "COLLEGE_OFFICE",
  notified: [] as string[][],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.role)) throw new Error("UNAUTHORIZED");
    return { collegeId: "c1", uid: "office1", role: h.role, email: "o@x.test" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => true }));
vi.mock("@/lib/audit/actorOf", () => ({ actorOf: async () => ({ name: "Office" }) }));
vi.mock("@/lib/notify", () => ({ batchNotify: async (_d: unknown, _c: unknown, uids: string[]) => { h.notified.push(uids); } }));
vi.mock("@/lib/faculty/facultyGroupsSwitch", () => ({ facultyGroupsOn: async () => false }));

import { DELETE, PUT } from "./route";

const C = "colleges/c1";
const DATE = "2099-03-10";
const put = (body: object) => PUT(new Request("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: DATE, reason: "College Day", version: 0, ...body }) }));
const saved = () => h.db.get(`${C}/classworkSuspendedDays/${DATE}`);

beforeEach(() => {
  h.role = "COLLEGE_OFFICE";
  h.notified = [];
  h.db = new FakeFirestore({
    [`${C}/facultyMembers/f1`]: { userUid: "u1", legalName: "A", department: "CSE", status: "ACTIVE" },
    [`${C}/facultyMembers/f2`]: { userUid: "gone", legalName: "B", status: "RESIGNED" },
    [`${C}/supportingStaff/s1`]: { userUid: "u2", legalName: "C", department: "VDL", status: "ACTIVE" },
  });
});

describe("class work suspended days", () => {
  it("saves the listed people with their rule, leaving out anyone who cannot be listed, and tells them", async () => {
    expect((await put({ people: { u1: "MUST", u2: "MAY", gone: "MUST", stranger: "MUST" } })).status).toBe(200);
    expect(saved()).toMatchObject({ date: DATE, reason: "College Day", people: { u1: "MUST", u2: "MAY" }, version: 1 });
    expect(h.notified).toEqual([["u1"], ["u2"]]);
  });

  it("refuses a stale copy, a past date, a bad rule and an empty list", async () => {
    await put({ people: { u1: "MUST" } });
    expect((await put({ people: { u2: "MAY" } })).status).toBe(409);
    expect((await put({ date: "2020-01-01", people: { u1: "MUST" } })).status).toBe(400);
    expect((await put({ version: 1, people: { u1: "SOMETIMES" } })).status).toBe(400);
    expect((await put({ version: 1, people: {} })).status).toBe(400);
    expect(saved()).toMatchObject({ people: { u1: "MUST" } });
  });

  it("removes a day", async () => {
    await put({ people: { u1: "MUST" } });
    expect((await DELETE(new Request(`http://localhost/x?date=${DATE}`, { method: "DELETE" }))).status).toBe(200);
    expect(saved()).toBeUndefined();
  });

  it.each(["HOD", "PANEL_MEMBER", "COLLEGE_STAFF"])("is closed to %s", async (role) => {
    h.role = role;
    expect((await put({ people: { u1: "MUST" } })).status).toBe(401);
    expect(saved()).toBeUndefined();
  });
});
