import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// An approved On Duty is stored as ON_LEAVE like every leave; the calendar shows it as On Duty.
const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/leave/access", () => ({ canAccessLeaveProfile: async () => true }));

import { GET } from "./route";

describe("GET /api/leave/attendance-calendar", () => {
  it("shows On Duty days as On Duty and other leave as On Leave", async () => {
    const record = (day: number, leaveApplicationId: string) => ({
      facultyId: "u1", date: new Date(`2027-01-0${day}T00:00:00+05:30`), status: "ON_LEAVE", leaveApplicationId,
    });
    h.db = new FakeFirestore({
      "colleges/c1/leaveRequests/od": { leaveTypeCode: "OD" },
      "colleges/c1/leaveRequests/cl": { leaveTypeCode: "CL" },
      "colleges/c1/attendanceRecords/u1_2027-01-04": record(4, "od"),
      "colleges/c1/attendanceRecords/u1_2027-01-05": record(5, "cl"),
    });
    const res = await GET(new Request("http://localhost/x?year=2027&month=1"));
    const { days } = (await res.json()) as { days: { day: number; status: string }[] };
    expect(days.sort((a, b) => a.day - b.day).map((d) => d.status)).toEqual(["ON_DUTY", "ON_LEAVE"]);
  });
});
