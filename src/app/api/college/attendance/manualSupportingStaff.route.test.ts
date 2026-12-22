import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Correct Attendance for SUPPORTING STAFF (office units such as Exam Cell / IQAC, centrally managed, department staff):
// the College Office, Principal and Vice Principal mark any of them; a unit head only their own unit's; the HOD none.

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
  body: JSON.stringify({ facultyId, date: "2026-12-04", checkIn: "08:20", reason: "Missed the scan" }),
}));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.db = new FakeFirestore({
    "colleges/c1/users/me": { name: "Me" },
    "colleges/c1/users/exam": { name: "Exam clerk", role: "COLLEGE_STAFF", department: "Exam Cell" },
    "colleges/c1/users/iqac": { name: "IQAC assistant", role: "COLLEGE_STAFF", department: "IQAC" },
    "colleges/c1/users/central": { name: "Accountant", role: "COLLEGE_STAFF" },
    "colleges/c1/users/dept": { name: "Lab assistant", role: "COLLEGE_STAFF", department: "CSE" },
    "colleges/c1/users/teacher": { name: "Teacher", role: "PANEL_MEMBER", department: "CSE" },
    "colleges/c1/facultyMembers/f1": { userUid: "teacher" },
  });
});

describe("Correct Attendance - supporting staff", () => {
  it.each(["COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL"])("%s marks every kind of supporting staff, but not faculty", async (role) => {
    h.role = role;
    for (const uid of ["exam", "iqac", "central", "dept"]) expect((await mark(uid)).status, uid).toBe(200);
    expect((h.db.get("colleges/c1/attendanceRecords/iqac_2026-12-04") as { source: string }).source).toBe("MANUAL");
    expect((await mark("teacher")).status).toBe(403);
  });

  it("the Exam Cell head marks only the Exam Cell's staff", async () => {
    h.role = "EXAM_CELL";
    expect((await mark("exam")).status).toBe(200);
    expect((await mark("iqac")).status).toBe(403);
    expect((await mark("central")).status).toBe(403);
  });

  it("the HOD marks no supporting staff", async () => {
    h.role = "HOD";
    expect((await mark("dept")).status).toBe(403);
    expect((await mark("iqac")).status).toBe(403);
  });
});
