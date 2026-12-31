import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { EMBEDDING_LENGTH } from "@/lib/attendance/faceThreshold";
import { clearUnitSettingsCache } from "@/lib/functionalUnits/attendanceSettings";

// Check-in on a class-work-suspended day (lib/attendance/suspendedDay.ts): a listed person comes at any time, even on
// a holiday, with no reason and never Late; anyone not listed is judged as on any other day.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "must", holiday: null as string | null }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => true }));
vi.mock("@/lib/leave/holidaysCount", () => ({ getHolidayNameForDate: async () => h.holiday, facultyDepartmentOf: async () => "" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ approvedLeavePartOn: async () => null }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => undefined }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {} }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => true }));

import { POST as checkIn } from "./check-in/route";

const C = "colleges/c1";
// Wednesday 2026-10-07, 14:00 IST - well after the 09:05 cut-off.
const NOW = new Date("2026-10-07T08:30:00Z").getTime();
const face = Array.from({ length: EMBEDDING_LENGTH }, () => 0);
const run = () => checkIn(new Request("http://localhost/x", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ latitude: 17.0001, longitude: 82.0001, accuracy: 15, faceDescriptor: face, capturedAt: Date.now() - 3_000 }),
}));
const record = () => h.db.get(`${C}/attendanceRecords/${h.uid}_2026-10-07`);

beforeEach(() => {
  clearUnitSettingsCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  h.uid = "must";
  h.holiday = null;
  h.db = new FakeFirestore({
    [C]: { campusLocation: { shape: "circle", latitude: 17.0, longitude: 82.0, radiusMeters: 300 }, name: "VWU" },
    ...Object.fromEntries(["must", "may", "other"].flatMap((u) => [
      [`${C}/users/${u}`, { name: u, role: "PANEL_MEMBER" }],
      [`${C}/facultyMembers/${u}`, { userUid: u, faceEmbedding: face }],
    ])),
    [`${C}/classworkSuspendedDays/2026-10-07`]: { date: "2026-10-07", reason: "College Day", people: { must: "MUST", may: "MAY" }, version: 1 },
  });
});
afterEach(() => vi.useRealTimers());

describe("check-in on a class work suspended day", () => {
  it.each([["must", "MUST"], ["may", "MAY"]])("lets %s check in late in the day, on time", async (uid, mode) => {
    h.uid = uid;
    expect((await run()).status).toBe(200);
    expect(record()).toMatchObject({ checkIn: "14:00", lateAfter: "23:59", suspendedDay: mode });
  });

  it("asks a listed person for no holiday reason", async () => {
    h.holiday = "Founders Day";
    expect((await run()).status).toBe(200);
    expect(record()).not.toHaveProperty("holidayWork");
  });

  it("still asks someone not listed for a late reason", async () => {
    h.uid = "other";
    const res = await run();
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("LATE_REASON_REQUIRED");
    expect(record()).toBeUndefined();
  });
});
