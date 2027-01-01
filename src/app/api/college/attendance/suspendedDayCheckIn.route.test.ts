import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { EMBEDDING_LENGTH } from "@/lib/attendance/faceThreshold";
import { clearUnitSettingsCache } from "@/lib/functionalUnits/attendanceSettings";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";

// Check-in on a class-work-suspended day (lib/attendance/suspendedDay.ts): nobody of the college is Late that day; a
// listed person also comes at any time, even on a holiday, with no reason.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "must", holiday: null as string | null, leave: null as string | null, permitted: null as string | null, leaveFails: false }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => true }));
vi.mock("@/lib/leave/holidaysCount", () => ({ getHolidayNameForDate: async () => h.holiday, facultyDepartmentOf: async () => "" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ approvedLeavePartOn: async () => { if (h.leaveFails) throw new Error("read failed"); return h.leave; } }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => h.permitted }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {} }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => true }));

import { POST as checkIn } from "./check-in/route";
import { GET as campusLocation } from "./campus-location/route";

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
  h.leave = null;
  h.permitted = null;
  h.leaveFails = false;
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

  it("is never Late for someone not listed either: no late reason, on time, no Must / May", async () => {
    h.uid = "other";
    expect((await run()).status).toBe(200);
    expect(record()).toMatchObject({ checkIn: "14:00", lateAfter: "23:59" });
    expect(record()).not.toHaveProperty("suspendedDay");
  });

  it("judges Late as usual on a day that is not suspended", async () => {
    h.uid = "other";
    h.db._delete(`${C}/classworkSuspendedDays/2026-10-07`);
    const res = await run();
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("LATE_REASON_REQUIRED");
  });
});

// The popup asks for a late reason when its clock is past the cut-off campus-location gives it.
describe("the check-in screen's cut-off", () => {
  const normalDay = () => { h.db._delete(`${C}/classworkSuspendedDays/2026-10-07`); };
  const cutoff = async () => ((await (await campusLocation()).json()) as { lateAfter: string }).lateAfter;

  it.each(["must", "may"])("is the end of the day for %s on a suspended day", async (uid) => {
    h.uid = uid;
    expect(await cutoff()).toBe("23:59");
  });

  it("is the end of the day for someone not listed too", async () => {
    h.uid = "other";
    expect(await cutoff()).toBe("23:59");
  });

  it("is the college's on a day that is not suspended", async () => {
    h.uid = "may";
    vi.setSystemTime(NOW + 24 * 3_600_000);
    expect(await cutoff()).toBe("09:05");
  });

  it("is 1 PM + grace on a forenoon-leave day", async () => {
    normalDay();
    h.uid = "other";
    h.leave = "FN";
    expect(await cutoff()).toBe("13:05");
  });

  it("is the Check In By of a standing Attendance Permission, as check-in stores it", async () => {
    normalDay();
    h.uid = "other";
    h.db.docs.set(`${C}/attendancePermissions/p1`, { uid: "other", status: "ACTIVE", from: "2026-10-01", to: "2026-10-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "15:00" });
    expect(await cutoff()).toBe("15:00");
    expect((await run()).status).toBe(200);
    expect(record()).toMatchObject({ lateAfter: "15:00" });
  });

  it("is the To time of an approved short permission", async () => {
    normalDay();
    h.uid = "other";
    h.db.docs.set(`${C}/permissionRequests/r1`, { uid: "other", date: "2026-10-07", status: "APPROVED", fromTime: "09:00", toTime: "14:30" });
    expect(await cutoff()).toBe("14:30");
  });

  it("is the end of the day under an HOD's check-in permission", async () => {
    normalDay();
    h.uid = "other";
    h.permitted = "10:00";
    expect(await cutoff()).toBe("23:59");
    expect((await run()).status).toBe(200);
  });
});

// The guarantee behind the fix: the screen asks for a reason exactly when check-in would demand one.
describe("the screen and check-in agree", () => {
  const permission = (checkInBy: string) => () => h.db.docs.set(`${C}/attendancePermissions/p1`, { uid: h.uid, status: "ACTIVE", from: "2026-10-01", to: "2026-10-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy });
  const short = (fromTime: string, toTime: string, status = "APPROVED") => () => h.db.docs.set(`${C}/permissionRequests/r1`, { uid: h.uid, date: "2026-10-07", status, fromTime, toTime });
  const CASES: [string, string, () => unknown][] = [
    ["a normal day", "other", () => {}],
    ["suspended, Must Come", "must", () => {}],
    ["suspended, May Come", "may", () => {}],
    ["suspended, not listed", "other", () => {}],
    ["suspended with forenoon leave", "may", () => { h.leave = "FN"; }],
    ["suspended on a holiday", "must", () => { h.holiday = "Founders Day"; }],
    ["forenoon leave", "other", () => { h.leave = "FN"; }],
    ["afternoon leave", "other", () => { h.leave = "AN"; }],
    ["a standing permission", "other", permission("10:30")],
    ["a standing permission on forenoon leave", "other", () => { h.leave = "FN"; permission("10:30")(); }],
    ["a morning short permission", "other", short("09:00", "11:00")],
    ["an afternoon short permission", "other", short("14:00", "16:00")],
    ["a short permission not yet approved", "other", short("09:00", "11:00", "PENDING")],
    ["an HOD check-in permission", "other", () => { h.permitted = "10:00"; }],
  ];
  // India times around every cut-off above.
  const TIMES = ["09:05", "09:06", "10:30", "10:31", "11:00", "11:01", "13:05", "13:06", "23:58"];

  it.each(CASES)("on %s", async (name, uid, arrange) => {
    const seeded = h.db.get(`${C}/classworkSuspendedDays/2026-10-07`)!;
    for (const time of TIMES) {
      h.uid = uid;
      h.leave = null;
      h.holiday = null;
      h.permitted = null;
      h.db.docs.delete(`${C}/attendanceRecords/${uid}_2026-10-07`);
      if (name.startsWith("suspended")) h.db.docs.set(`${C}/classworkSuspendedDays/2026-10-07`, seeded);
      else h.db._delete(`${C}/classworkSuspendedDays/2026-10-07`);
      arrange();
      vi.setSystemTime(new Date(`2026-10-07T${time}:00+05:30`));
      const { lateAfter } = (await (await campusLocation()).json()) as { lateAfter: string };
      const res = await run();
      const demanded = res.status === 400 && (await res.json()).code === "LATE_REASON_REQUIRED";
      expect({ time, asks: isLateCheckIn(time, null, lateAfter) }).toEqual({ time, asks: demanded });
    }
  });

  it("keeps a listed person on time when the leave read fails", async () => {
    h.leaveFails = true;
    expect(((await (await campusLocation()).json()) as { lateAfter: string }).lateAfter).toBe("23:59");
  });

  it("still gives the area and the college's cut-off when the leave read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.db._delete(`${C}/classworkSuspendedDays/2026-10-07`);
    h.uid = "other";
    h.leaveFails = true;
    const res = await campusLocation();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ lateAfter: "09:05", campusLocation: { radiusMeters: 300 } });
  });
});

