import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const state = vi.hoisted(() => ({ db: null as unknown, session: null as unknown }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => state.db, getAdminAuth: () => ({}), getAdminStorage: () => ({}) }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => state.session,
  requireRole: async () => state.session,
  verifySession: async () => state.session,
  isCollegeAdmin: () => false,
  isDepartmentOffice: () => true,
}));
vi.mock("@/lib/attendance/officeUnitsServer", () => ({ departmentHasHod: async () => true }));
vi.mock("@/lib/functionalUnits/leaveRoute", () => ({ resolveUnitRoute: async () => null, unitFirst: async () => ({ unitRoute: null, hasHod: true }), withUnitHeadMessage: () => "" }));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlyBlock: async () => null }));

import { resolveLeaveTarget } from "./leaveTarget";
import { ownRequestRoles } from "./officeSeat";
import { handoverableRoles } from "./roleDelegation";
import { PATCH } from "@/app/api/leave/applications/[id]/route";

// VWU's routing: Supporting Staff and Faculty to the HOD, the HOD to the Vice Principal.
const routing = { PANEL_MEMBER: "HOD" as const, COLLEGE_STAFF: "HOD" as const, HOD: "VICE_PRINCIPAL" as const };

const users = {
  "colleges/c/users/staff": { role: "COLLEGE_STAFF", seatRoles: ["DEPARTMENT_OFFICE"] },
  "colleges/c/users/faculty": { role: "PANEL_MEMBER", seatRoles: ["DEPARTMENT_OFFICE"] },
  "colleges/c/users/hod": { role: "PANEL_MEMBER", seatRoles: ["HOD"] },
  "colleges/c/users/both": { role: "PANEL_MEMBER", seatRoles: ["HOD", "DEPARTMENT_OFFICE"] },
};
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore(users);
  state.db = db;
});

const stagesFor = async (uid: string, heldRoles: string[], fallbackRole = "HOD") =>
  (await resolveLeaveTarget(db as unknown as Firestore, "c", {
    uid, routing, heldRoles, fallbackRole, department: "CHEMISTRY", leaveType: null, totalDays: 1, year: 2026,
  })).stages;

describe("a Department Officer's own request", () => {
  it("goes where their own role goes, not where an HOD's goes", async () => {
    expect(await stagesFor("staff", ["HOD", "COLLEGE_STAFF"])).toEqual(["HOD"]);
    expect(await stagesFor("faculty", ["HOD", "PANEL_MEMBER"])).toEqual(["HOD"]);
  });

  it("still goes to the Vice Principal for a real HOD, with or without the office seat", async () => {
    expect(await stagesFor("hod", ["HOD", "PANEL_MEMBER"])).toEqual(["VICE_PRINCIPAL"]);
    expect(await stagesFor("both", ["HOD", "PANEL_MEMBER"])).toEqual(["VICE_PRINCIPAL"]);
  });

  it("is stored under their own role", async () => {
    expect(await ownRequestRoles(db as unknown as Firestore, "c", "staff", ["HOD", "COLLEGE_STAFF"], "HOD"))
      .toEqual({ heldRoles: ["COLLEGE_STAFF"], role: "COLLEGE_STAFF" });
  });

  it("asks for no HOD handover", () => {
    expect(handoverableRoles(users["colleges/c/users/staff"])).toEqual([]);
    expect(handoverableRoles(users["colleges/c/users/hod"])).toEqual(["HOD"]);
    expect(handoverableRoles({ role: "DEPARTMENT_OFFICE" })).toEqual(["HOD"]);
  });

  it("cannot be decided by themselves", async () => {
    const day = { toDate: () => new Date("2099-01-05T00:00:00Z") };
    db.docs.set("colleges/c/leaveRequests/l1", { uid: "staff", status: "PENDING_HOD", department: "CHEMISTRY", totalDays: 1, fromDate: day, toDate: day });
    state.session = { uid: "staff", role: "HOD", collegeId: "c", roles: ["HOD", "COLLEGE_STAFF"], realRole: "DEPARTMENT_OFFICE" };
    const res = await PATCH(
      new Request("http://test/api/leave/applications/l1", { method: "PATCH", body: JSON.stringify({ action: "APPROVE" }) }),
      { params: Promise.resolve({ id: "l1" }) },
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "You cannot decide your own leave request." });
    expect(db.docs.get("colleges/c/leaveRequests/l1")?.status).toBe("PENDING_HOD");
  });
});
