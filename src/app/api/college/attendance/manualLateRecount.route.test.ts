import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Correcting an existing check-in time re-checks lateness: the "3 late -> 0.5 CL" count follows the corrected time.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, recorded: 0, reversed: 0, permitted: null as string | null }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod1", role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: async () => ({}), canHodEditDepartment: () => true, canHodManageFacultyDepartment: () => true }));
vi.mock("@/lib/attendance/attendanceWindow", () => ({ isManualEditWindowOpen: () => true, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE: "closed" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async () => false }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => h.permitted }));
vi.mock("@/lib/attendance/attendanceTimingsServer", () => ({ collegeLateAfter: async () => "08:10" }));
vi.mock("@/lib/notify", () => ({ notify: async () => {} }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({
  recordLateCheckIn: async () => { h.recorded++; },
  reverseLateCheckIn: async () => { h.reversed++; },
}));

import { POST } from "./manual/route";

const DATE = "2026-11-18";
const REC = `colleges/c1/attendanceRecords/u1_${DATE}`;
const correct = (checkIn: string) => POST(new Request("http://localhost/x", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ facultyId: "u1", date: DATE, checkIn, reason: "Attendance testing" }),
}));
const existing = (v: Record<string, unknown>) => h.db.docs.set(REC, { facultyId: "u1", status: "PRESENT", lateAfter: "08:10", ...v });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.recorded = 0; h.reversed = 0; h.permitted = null;
  h.db = new FakeFirestore({ "colleges/c1/users/u1": { name: "K", department: "CHEM", role: "PANEL_MEMBER" }, "colleges/c1/users/hod1": { name: "HOD" } });
});

describe("Correct Attendance re-checks lateness", () => {
  it("late -> on time takes the late day back", async () => {
    existing({ checkIn: "11:14", source: "BIOMETRIC" });
    expect((await correct("07:44")).status).toBe(200);
    expect([h.recorded, h.reversed]).toEqual([0, 1]);
  });
  it("on time -> late counts it once", async () => {
    existing({ checkIn: "08:00", source: "BIOMETRIC" });
    await correct("08:40");
    expect([h.recorded, h.reversed]).toEqual([1, 0]);
  });
  it("late -> still late changes nothing", async () => {
    existing({ checkIn: "08:30", source: "MANUAL" });
    await correct("08:28");
    expect([h.recorded, h.reversed]).toEqual([0, 0]);
  });
  it("an imported late day was never counted, so it is not taken back", async () => {
    existing({ checkIn: "09:30", source: "IMPORTED" });
    await correct("08:00");
    expect([h.recorded, h.reversed]).toEqual([0, 0]);
  });
  it("a day excused by a leave is left alone", async () => {
    existing({ checkIn: "09:30", source: "BIOMETRIC", lateExcused: true });
    await correct("10:00");
    expect([h.recorded, h.reversed]).toEqual([0, 0]);
  });
  it("a permission on the day: never late", async () => {
    h.permitted = "08:30";
    existing({ checkIn: "08:00", source: "BIOMETRIC" });
    await correct("08:25");
    expect([h.recorded, h.reversed]).toEqual([0, 0]);
  });
});
