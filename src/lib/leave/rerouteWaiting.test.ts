import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const { notifyPendingApprover, notifyPermissionRequested } = vi.hoisted(() => ({ notifyPendingApprover: vi.fn(async () => {}), notifyPermissionRequested: vi.fn(async () => {}) }));
vi.mock("@/lib/leave/adjustmentRequests", () => ({ notifyPendingApprover }));
vi.mock("@/lib/leave/permissionNotify", () => ({ notifyPermissionRequested }));
vi.mock("@/lib/firestore/collegeSettings", () => ({ loadCollegeSettings: async () => ({}) }));
vi.mock("@/lib/leave/groupLeavePolicy", () => ({ loadGroupLeavePolicy: async () => null }));
vi.mock("@/lib/attendance/officeUnitsServer", () => ({ departmentHasHod: async () => true }));
vi.mock("@/lib/functionalUnits/leaveRoute", () => ({ resolveUnitRoute: async () => null }));
vi.mock("@/lib/officeUnits/server", () => ({ resolveOfficeRoute: async () => null }));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlyBlock: async () => null }));

import { rerouteWaitingRequests } from "./rerouteWaiting";

const update = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});
const docOf = (id: string, data: Record<string, unknown>) => ({ id, data: () => data, updateTime: "t", ref: { update: (...a: unknown[]) => update(id, ...(a as [])) } });
const future = { toDate: () => new Date("2099-01-05T00:00:00Z") };

function fakeDb(leaves: ReturnType<typeof docOf>[], permissions: ReturnType<typeof docOf>[]) {
  const users: Record<string, unknown> = { hod: { role: "PANEL_MEMBER", seatRoles: ["HOD"] }, fac: { role: "PANEL_MEMBER" } };
  const query = (docs: unknown[]) => ({ where: () => ({ get: async () => ({ docs }) }) });
  const college = {
    collection: (name: string) => name === "users"
      ? { doc: (uid: string) => ({ get: async () => ({ data: () => users[uid] }) }) }
      : query(name === "leaveRequests" ? leaves : permissions),
  };
  return { collection: () => ({ doc: () => college }) } as unknown as Firestore;
}

const routing = { HOD: ["VICE_PRINCIPAL" as const, "PRINCIPAL" as const], PANEL_MEMBER: "HOD" as const };

describe("rerouteWaitingRequests", () => {
  beforeEach(() => vi.clearAllMocks());

  it("moves a waiting request of a changed role to the new approvers and tells them", async () => {
    const db = fakeDb(
      [docOf("l1", { uid: "hod", status: "PENDING_PRINCIPAL", department: "CSE", fromDate: future, totalDays: 1 })],
      [docOf("p1", { uid: "hod", role: "HOD", status: "PENDING_PRINCIPAL", approverStage: "PRINCIPAL", department: "CSE" })],
    );
    const moved = await rerouteWaitingRequests(db, "c", routing, new Set(["HOD"]));
    expect(moved).toEqual({ leaves: 1, permissions: 1, failed: 0 });
    expect(update).toHaveBeenCalledWith("l1", expect.objectContaining({ status: "PENDING_VICE_PRINCIPAL", approverStages: ["VICE_PRINCIPAL", "PRINCIPAL"] }), { lastUpdateTime: "t" });
    expect(update).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "PENDING_VICE_PRINCIPAL", approverStage: "VICE_PRINCIPAL", chain: ["VICE_PRINCIPAL"] }), { lastUpdateTime: "t" });
    expect(notifyPendingApprover).toHaveBeenCalledTimes(1);
    expect(notifyPermissionRequested).toHaveBeenCalledTimes(1);
  });

  it("keeps substitute acceptance in place, changing only who it goes to afterwards", async () => {
    const db = fakeDb([docOf("l1", { uid: "hod", status: "PENDING_ACCEPTANCE", postAcceptanceStatus: "PENDING_PRINCIPAL", fromDate: future, totalDays: 1 })], []);
    await rerouteWaitingRequests(db, "c", routing, new Set(["HOD"]));
    const patch = (update.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(patch.postAcceptanceStatus).toBe("PENDING_VICE_PRINCIPAL");
    expect(patch).not.toHaveProperty("status");
    expect(notifyPendingApprover).not.toHaveBeenCalled();
  });

  it("leaves other roles, forwarded requests and expired ones alone", async () => {
    const db = fakeDb([
      docOf("other", { uid: "fac", status: "PENDING_HOD", fromDate: future, totalDays: 1 }),
      docOf("forwarded", { uid: "hod", status: "PENDING_PRINCIPAL", hodAction: {}, fromDate: future, totalDays: 1 }),
      docOf("old", { uid: "hod", status: "PENDING_PRINCIPAL", fromDate: { toDate: () => new Date("2020-01-05T00:00:00Z") }, totalDays: 1 }),
    ], []);
    const moved = await rerouteWaitingRequests(db, "c", routing, new Set(["HOD"]));
    expect(moved.leaves).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });
});
