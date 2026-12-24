import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Correct Attendance for Office-Only Faculty: the College Office (or Principal) marks them; their HOD can't.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, role: "COLLEGE_OFFICE" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "me", role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: async () => ({}), canHodEditDepartment: () => true, canHodManageFacultyDepartment: () => true }));
vi.mock("@/lib/attendance/attendanceWindow", () => ({ isManualEditWindowOpen: () => true, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE: "closed" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async () => false }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => null }));
vi.mock("@/lib/attendance/attendanceTimingsServer", () => ({ collegeLateAfter: async () => "08:10" }));
vi.mock("@/lib/notify", () => ({ notify: async () => {} }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {}, reverseLateCheckIn: async () => {} }));

import { POST } from "./manual/route";

const mark = (facultyId: string) => POST(new Request("http://localhost/x", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ facultyId, date: "2026-12-04", checkIn: "08:20", reason: "Face scan not working" }),
}));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.db = new FakeFirestore({
    "colleges/c1/settings/facultyGroups": { enabled: true },
    "colleges/c1/users/me": { name: "Me" },
    "colleges/c1/users/u1": { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM" },
    "colleges/c1/users/u2": { name: "Teacher", role: "PANEL_MEMBER", department: "CHEM" },
    "colleges/c1/facultyMembers/f1": { userUid: "u1", officeOnly: { reason: "Office work" } },
    "colleges/c1/facultyMembers/f2": { userUid: "u2" },
  });
});

describe("Correct Attendance - Office-Only Faculty", () => {
  it("the College Office marks an Office-Only faculty member, not other faculty", async () => {
    h.role = "COLLEGE_OFFICE";
    expect((await mark("u1")).status).toBe(200);
    expect((h.db.get("colleges/c1/attendanceRecords/u1_2026-12-04") as { source: string }).source).toBe("MANUAL");
    expect((await mark("u2")).status).toBe(403);
  });
  it("the HOD can't mark an Office-Only faculty member", async () => {
    h.role = "HOD";
    expect((await mark("u1")).status).toBe(403);
    expect((await mark("u2")).status).toBe(200);
  });
  it("the HOD can't mark a College or Admin group faculty member; the College Office can", async () => {
    h.db.docs.set("colleges/c1/facultyMembers/f2", { userUid: "u2", employeeCategory: "CONTRACT" });
    h.role = "HOD";
    expect((await mark("u2")).status).toBe(403);
    h.role = "COLLEGE_OFFICE";
    expect((await mark("u2")).status).toBe(200);
  });
  it("the Principal can", async () => {
    h.role = "PRINCIPAL";
    expect((await mark("u1")).status).toBe(200);
  });
});
