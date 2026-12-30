// Random sequences of actions on one leave request, run through the real routes: some one after another, some at the
// same moment with random database timing. After every step the request and the balance must still make sense.
import { describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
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
vi.mock("@/lib/budget/departmentScope", () => ({ resolveHodDepartments: async () => ["CSE"] }));
vi.mock("@/lib/faculty/officeManaged", () => ({ isOfficeManaged: async () => false, OFFICE_MANAGED_MESSAGE: "" }));
vi.mock("@/lib/leave/identity", () => ({
  resolveEmployeeIdentity: async () => ({ name: "Me", department: "CSE", isTeachingStaff: false, dateOfJoining: new Date(2024, 0, 1) }),
  resolveStaffGender: async () => null,
}));
vi.mock("@/lib/leave/attendanceSync", () => ({ syncApprovedLeaveToAttendance: async () => {}, revokeFutureLeaveFromAttendance: async () => {} }));

import { PATCH } from "@/app/api/leave/applications/[id]/route";
import { POST as respond } from "@/app/api/leave/applications/[id]/adjustment-response/route";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const REQ = "colleges/c/leaveRequests/l1";
const BAL = "colleges/c/leaveBalances/me_CL_2099";
const day = Timestamp.fromDate(new Date("2099-01-05T00:00:00Z"));
const who = (uid: string, role = "PANEL_MEMBER") => ({ uid, role, collegeId: "c", roles: [role], realRole: role });

type Action = "acceptA" | "acceptB" | "declineA" | "edit" | "approve" | "reject" | "cancel";
const actionArb = fc.constantFrom<Action>("acceptA", "acceptB", "declineA", "edit", "approve", "reject", "cancel");
const session: Record<Action, unknown> = {
  acceptA: who("a"), acceptB: who("b"), declineA: who("a"), edit: who("me"), approve: who("hod", "HOD"), reject: who("hod", "HOD"), cancel: who("me"),
};

function run(action: Action) {
  state.sessions.push(session[action]);
  const isAnswer = action === "acceptA" || action === "acceptB" || action === "declineA";
  const body = isAnswer ? { response: action === "declineA" ? "DECLINE" : "ACCEPT" }
    : action === "cancel" ? { action: "CANCEL", reason: "x" }
    : action === "edit" ? { action: "EDIT", fromDate: "2099-01-06", toDate: "2099-01-06", reason: "changed" } : { action: action === "approve" ? "APPROVE" : "REJECT", remarks: "x" };
  return (isAnswer ? respond : PATCH)(new Request("http://t", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "l1" }) });
}

function world(seed: number, totalDays: number, used: number) {
  const fake = new FakeFirestore({ latencyMs: 2, seed });
  fake.seed(REQ, {
    collegeId: "c", uid: "me", employeeName: "Me", status: "PENDING_ACCEPTANCE", postAcceptanceStatus: "PENDING_HOD",
    department: "CSE", leaveTypeCode: "CL", fromDate: day, toDate: day, totalDays, reason: "r",
    adjustmentRequests: ["a", "b"].map((u) => ({ kind: "HANDOVER", assigneeUid: u, assigneeName: u, status: "PENDING" })),
  });
  fake.seed(BAL, { collegeId: "c", uid: "me", leaveTypeCode: "CL", year: 2099, entitled: 12, used, pending: 0 });
  state.db = asFirestore(fake);
  state.sessions = [];
  return fake;
}

const reached: Record<string, number> = {};

/** The real database stores a written Date as a Timestamp; the in-memory one keeps the Date. */
function asStored(fake: FakeFirestore) {
  const req = fake.read(REQ)!;
  const stamp = (v: unknown) => (v instanceof Date ? Timestamp.fromDate(v) : v);
  if (req.fromDate instanceof Date || req.toDate instanceof Date) fake.seed(REQ, { ...req, fromDate: stamp(req.fromDate), toDate: stamp(req.toDate) });
}

describe("a leave request under any order of actions", () => {
  it("stays consistent: cancelled and rejected are final, and the balance matches the status", async () => {
    // Each step is one action, or two made at the same moment.
    const step = fc.array(actionArb, { minLength: 1, maxLength: 2 });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 10_000 }), fc.constantFrom(0.5, 1, 2, 5), fc.constantFrom(0, 3, 11, 12),
      fc.array(step, { minLength: 1, maxLength: 8 }),
      async (seed, totalDays, used, steps) => {
        const fake = world(seed, totalDays, used);
        let final: string | null = null;
        let approved = false;
        for (const actions of steps) {
          const results = await Promise.all(actions.map(run));
          asStored(fake);
          const req = fake.read(REQ)!;
          const status = req.status as string;
          for (const r of results) expect(r!.status).toBeLessThan(500);
          actions.forEach((a, i) => { if (a === "cancel" && results[i]!.status === 200) expect(status).toBe("CANCELLED"); });
          if (final) expect(status).toBe(final);
          // An approved leave is never put back to waiting: only its requester's cancel moves it.
          if (approved) expect(["APPROVED", "CANCELLED"]).toContain(status);
          if (status === "APPROVED") approved = true;
          reached[status] = (reached[status] ?? 0) + 1;
          if (status === "CANCELLED" || status === "REJECTED") final = status;
          const charged = status === "APPROVED" ? (req.totalDays as number) - ((req.lopDays as number) ?? 0) : 0;
          expect(fake.read(BAL)!.used).toBe(used + charged);
          if (status === "APPROVED") expect(req.lopDays).toBe(Math.max(0, (req.totalDays as number) - (12 - used)));
          // Nothing moves on to the approver while someone listed for cover has not accepted.
          if (status === "PENDING_HOD" || status === "APPROVED") {
            expect((req.adjustmentRequests as { status: string }[]).filter((a) => a.status !== "ACCEPTED")).toEqual([]);
          }
        }
      },
    ), { numRuns: 400 });
    console.log("states reached", JSON.stringify(reached));
  }, 300_000);
});

// An edit is written only if the request is still what it read, so it can never undo a cancel or a decision made at
// the same moment.
describe("an edit made while something else happens", () => {
  const together = async (other: Action, ready: boolean, final: string) => {
    let won = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const fake = world(seed, 1, 0);
      if (ready) { await run("acceptA"); await run("acceptB"); }
      const [edit, res] = await Promise.all([run("edit"), run(other)]);
      asStored(fake);
      for (const r of [edit!, res!]) expect([200, 400, 409]).toContain(r.status);
      if (res!.status === 200) { won++; expect(fake.read(REQ)!.status).toBe(final); }
      expect(fake.read(BAL)!.used).toBe(fake.read(REQ)!.status === "APPROVED" ? 1 : 0);
    }
    expect(won).toBeGreaterThan(0);
  };

  it("does not bring back a leave the requester cancelled", async () => {
    await together("cancel", false, "CANCELLED");
  });

  it("does not put an approved leave back to waiting", async () => {
    await together("approve", true, "APPROVED");
  });

  it("does not reopen a rejected leave", async () => {
    await together("reject", true, "REJECTED");
  });
});
