import { describe, expect, it } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { loadFacultyMonthlyReport } from "./server";

describe("loadFacultyMonthlyReport", () => {
  it("joins classes and permissions to each person and keeps going when leave can't be read", async () => {
    const { firestore } = fakeFs({
      "colleges/c1/studentAttendance/s1": { facultyId: "u1", status: "SUBMITTED", date: "2026-11-03" },
      "colleges/c1/studentAttendance/s2": { facultyId: "u1", status: "SUBMITTED", date: "2026-11-04", substituteForFacultyId: "u2" },
      "colleges/c1/studentAttendance/s3": { facultyId: "u1", status: "SUBMITTED", date: "2026-12-01" },
      "colleges/c1/studentAttendance/s4": { facultyId: "u2", status: "DRAFT", date: "2026-11-03" },
      "colleges/c1/permissionRequests/p1": { uid: "u1", date: "2026-11-05", status: "APPROVED", minutes: 60 },
      "colleges/c1/attendancePermissions/a1": { uid: "u2", from: "2026-11-01", to: "2026-11-30", status: "ACTIVE" },
    });
    const { rows } = await loadFacultyMonthlyReport(firestore, "c1", [
      { uid: "u2", name: "Bee", department: "CSE", role: "PANEL_MEMBER" },
      { uid: "u1", name: "Ann", department: "CSE", role: "HOD" },
    ], 2026, 11);
    expect(rows.map((r) => r.name)).toEqual(["Ann", "Bee"]);
    expect(rows[0]).toMatchObject({ role: "HOD", classes: { conducted: 2, substitute: 1 }, permissions: { approved: 1, minutes: 60, standing: 0 } });
    expect(rows[1]).toMatchObject({ role: "Faculty", classes: { conducted: 0 }, permissions: { approved: 0, standing: 1 } });
  });
});
