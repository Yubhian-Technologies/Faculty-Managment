import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";

const state = vi.hoisted(() => ({ db: null as unknown, sessions: [] as unknown[] }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => state.db, getAdminAuth: () => ({}), getAdminStorage: () => ({}) }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => state.sessions.shift(), requireRole: async () => state.sessions.shift(),
  isCollegeAdmin: () => false, isDepartmentOffice: () => false,
}));
vi.mock("@/lib/notify", () => ({
  notify: async () => {}, notifyRole: async () => {}, getDepartmentHeadUids: async () => [], getDepartmentHeadUid: async () => null,
}));
vi.mock("@/lib/notifications/workflowNotifications", () => ({ resolveWorkflowNotifications: async () => {}, emitWorkflowNotification: async () => {} }));
vi.mock("@/lib/attendance/officeUnitsServer", () => ({ departmentHasHod: async () => true }));

import { POST as respond } from "@/app/api/leave/applications/[id]/adjustment-response/route";
import { PATCH as leavePatch } from "@/app/api/leave/applications/[id]/route";
import { PATCH as permissionPatch } from "@/app/api/leave/permissions/[id]/route";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const SEEDS = 25;
const REQ = "colleges/c/leaveRequests/l1";
const day = Timestamp.fromDate(new Date("2099-01-05T00:00:00Z"));
const who = (uid: string, role = "PANEL_MEMBER") => ({ uid, role, collegeId: "c", roles: [role], realRole: role });
type Handler = typeof leavePatch;
const call = (fn: Handler, body: unknown, id = "l1") =>
  fn(new Request("http://t", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const handover = (uid: string) => ({ kind: "HANDOVER", assigneeUid: uid, assigneeName: uid, status: "PENDING" });

function leave(seed: number, assignees: string[]) {
  const fake = new FakeFirestore({ latencyMs: 4, seed });
  fake.seed(REQ, {
    collegeId: "c", uid: "me", employeeName: "Me", status: "PENDING_ACCEPTANCE", postAcceptanceStatus: "PENDING_HOD",
    department: "CSE", fromDate: day, toDate: day, totalDays: 1, reason: "r", adjustmentRequests: assignees.map(handover),
  });
  state.db = asFirestore(fake);
  return fake;
}

beforeEach(() => { state.sessions = []; });

describe("answers to a cover request", () => {
  it("two substitutes accepting at once both count, and the leave moves to its approver", async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const fake = leave(seed, ["a", "b"]);
      state.sessions = [who("a"), who("b")];
      const res = await Promise.all([call(respond, { response: "ACCEPT" }), call(respond, { response: "ACCEPT" })]);
      expect(res.map((r) => r.status), `seed ${seed}`).toEqual([200, 200]);
      expect((fake.read(REQ)!.adjustmentRequests as { status: string }[]).map((a) => a.status), `seed ${seed}`).toEqual(["ACCEPTED", "ACCEPTED"]);
      expect(fake.read(REQ)!.status, `seed ${seed}`).toBe("PENDING_HOD");
    }
  });

  it("never brings back a leave the requester was told is cancelled", async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const fake = leave(seed, ["a"]);
      state.sessions = seed % 2 ? [who("a"), who("me")] : [who("me"), who("a")];
      const accept = () => call(respond, { response: "ACCEPT" });
      const cancel = () => call(leavePatch, { action: "CANCEL", reason: "x" });
      const res = await Promise.all(seed % 2 ? [accept(), cancel()] : [cancel(), accept()]);
      const cancelRes = res[seed % 2 ? 1 : 0];
      if (cancelRes.status === 200) expect(fake.read(REQ)!.status, `seed ${seed}`).toBe("CANCELLED");
      else expect(cancelRes.status, `seed ${seed}`).toBe(409);
    }
  });
});

describe("a permission cancelled while it is being approved", () => {
  it("lets only one of the two through", async () => {
    const path = "colleges/c/permissionRequests/p1";
    for (let seed = 1; seed <= SEEDS; seed++) {
      const fake = new FakeFirestore({ latencyMs: 4, seed });
      fake.seed(path, { uid: "me", status: "PENDING_PRINCIPAL", approverStage: "PRINCIPAL", date: "2099-01-05", employeeName: "Me" });
      state.db = asFirestore(fake);
      state.sessions = [who("me"), who("p", "PRINCIPAL")];
      const [cancel, approve] = await Promise.all([
        call(permissionPatch, { action: "CANCEL" }, "p1"), call(permissionPatch, { action: "APPROVE" }, "p1"),
      ]);
      expect([cancel.status, approve.status].sort(), `seed ${seed}`).toEqual([200, 409]);
      expect(fake.read(path)!.status, `seed ${seed}`).toBe(cancel.status === 200 ? "CANCELLED" : "APPROVED");
    }
  });
});
