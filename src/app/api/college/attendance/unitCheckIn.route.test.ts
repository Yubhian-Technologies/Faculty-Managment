import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { EMBEDDING_LENGTH } from "@/lib/attendance/faceThreshold";
import { clearUnitSettingsCache } from "@/lib/functionalUnits/attendanceSettings";

// Functional Units: a unit member checks in / out inside the UNIT's area and is judged Late on the unit's timings; the
// record stays in their own college. A member of a unit with no area set is refused with a clear message. Their HOD
// can't correct their attendance (the unit head does); the Principal still can.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: null as null | { collegeId: string; uid: string; role: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!h.session || (roles.length && !roles.includes(h.session.role))) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => true }));
vi.mock("@/lib/leave/holidaysCount", () => ({ getHolidayNameForDate: async () => null, facultyDepartmentOf: async () => "" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async () => false, approvedLeavePartOn: async () => null }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => undefined }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {}, reverseLateCheckIn: async () => {} }));
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: async () => ({}), canHodEditDepartment: () => true, canHodManageFacultyDepartment: () => true }));
vi.mock("@/lib/attendance/attendanceWindow", async (orig) => ({ ...(await orig<object>()), isManualEditWindowOpen: () => true, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE: "closed" }));
vi.mock("@/lib/notify", () => ({ notify: async () => {} }));

import { POST as checkIn } from "./check-in/route";
import { POST as checkOut } from "./check-out/route";
import { GET as campusLocation } from "./campus-location/route";
import { POST as manual } from "./manual/route";

const C = "colleges/c1";
// Wednesday 2026-10-07, 09:45 IST.
const NOW = new Date("2026-10-07T04:15:00Z").getTime();
const DAY = "2026-10-07";
const base = (v: number) => Array.from({ length: EMBEDDING_LENGTH }, () => v);
const away = (d: number) => { const a = base(0); a[0] = d; return a; };
const COLLEGE_AREA = { shape: "circle", latitude: 17.0, longitude: 82.0, radiusMeters: 300 };
const UNIT_AREA = { shape: "circle", latitude: 17.2, longitude: 82.2, radiusMeters: 200 };
const post = (handler: (r: Request) => Promise<Response>, body: Record<string, unknown>) =>
  handler(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const at = (lat: number, lng: number, over: Record<string, unknown> = {}) => ({
  latitude: lat, longitude: lng, accuracy: 15, faceDescriptor: away(0.2), capturedAt: Date.now() - 3_000, lateReason: "Traffic", ...over,
});
const UNIT = {
  locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, version: 1,
  head: { uid: "head1", collegeId: "c2", collegeName: "VIT", facultyId: "fh", name: "SITA", department: "X" },
  timings: { startTime: "09:30", graceMinutes: 20 }, campusLocation: UNIT_AREA,
};

beforeEach(() => {
  clearUnitSettingsCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.session = { collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" };
  h.db = new FakeFirestore({
    [C]: { campusLocation: COLLEGE_AREA },
    [`${C}/users/u1`]: { name: "Dr Rao", department: "CSE", role: "PANEL_MEMBER" },
    [`${C}/users/u2`]: { name: "Dr Plain", department: "CSE", role: "PANEL_MEMBER" },
    [`${C}/users/hod1`]: { name: "HOD", role: "HOD" },
    [`${C}/users/pr1`]: { name: "Principal", role: "PRINCIPAL" },
    [`${C}/facultyMembers/f1`]: { userUid: "u1", faceEmbedding: base(0) },
    [`${C}/facultyMembers/f2`]: { userUid: "u2", faceEmbedding: base(0) },
    [`${C}/functionalUnitOf/u1`]: { personKey: "u1", locationId: "L", active: { unitId: "M", unitName: "Admission Hub", parentId: null, role: "MEMBER", since: "2026-10-01" } },
    "locations/L/functionalUnits/M": UNIT,
  });
});
afterEach(() => vi.useRealTimers());

describe("check-in at a functional unit", () => {
  it("a member checks in inside the UNIT's area (not the college's), judged on the unit's timings", async () => {
    expect((await post(checkIn, at(17.0001, 82.0001))).status).toBe(403); // the college campus is not their place now
    const res = await post(checkIn, at(17.2001, 82.2001));
    expect(res.status).toBe(200);
    const rec = h.db.get(`${C}/attendanceRecords/u1_${DAY}`)!;
    expect(rec).toMatchObject({ status: "PRESENT", checkIn: "09:45", lateAfter: "09:50" }); // 09:30 + 20: on time
  });

  it("check-out also at the unit's area", async () => {
    expect((await post(checkIn, at(17.2001, 82.2001))).status).toBe(200);
    vi.setSystemTime(NOW + 8 * 3_600_000);
    expect((await post(checkOut, at(17.0001, 82.0001))).status).toBe(403);
    expect((await post(checkOut, at(17.2001, 82.2001))).status).toBe(200);
  });

  it("someone not in a unit: the college's area and cut-off, as before", async () => {
    h.session = { collegeId: "c1", uid: "u2", role: "PANEL_MEMBER" };
    expect((await post(checkIn, at(17.2001, 82.2001))).status).toBe(403);
    expect((await post(checkIn, at(17.0001, 82.0001))).status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u2_${DAY}`)).toMatchObject({ lateAfter: "09:05" });
  });

  it("a unit with no area set refuses check-in, naming the unit (never the college's area)", async () => {
    h.db.docs.set("locations/L/functionalUnits/M", { ...UNIT, campusLocation: null });
    const res = await post(checkIn, at(17.0001, 82.0001));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Admission Hub is not set yet/);
  });

  it("a class-work-suspended day of their college: never Late on the unit's timings, check out at any time", async () => {
    vi.setSystemTime(new Date("2026-10-07T05:30:00Z").getTime()); // 11:00 IST: after the unit's 09:50 cut-off, before closing
    const noReason = (over: Record<string, unknown> = {}) => at(17.2001, 82.2001, { lateReason: undefined, ...over });
    // A normal day: a late reason is needed and leaving at 11:00 is early.
    expect((await post(checkIn, noReason())).status).toBe(400);
    h.db._set(`${C}/classworkSuspendedDays/${DAY}`, { date: DAY, reason: "College Day", people: {}, version: 1 }, false);
    expect((await post(checkIn, noReason())).status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u1_${DAY}`)).toMatchObject({ checkIn: "11:00", lateAfter: "23:59" });
    const out = await post(checkOut, noReason());
    expect(out.status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u1_${DAY}`)).toMatchObject({ checkOut: "11:00" });
  });

  it("the check-in screen gets the unit's area, cut-off and name", async () => {
    const body = await (await campusLocation()).json();
    expect(body).toMatchObject({ campusLocation: UNIT_AREA, lateAfter: "09:50", unitName: "Admission Hub" });
    h.session = { collegeId: "c1", uid: "u2", role: "PANEL_MEMBER" };
    const plain = await (await campusLocation()).json();
    expect(plain).toEqual({ campusLocation: COLLEGE_AREA, lateAfter: "09:05" });
  });

  it("on a class-work-suspended day the check-in screen gets 23:59, so it asks no late reason (unit member and everyone else)", async () => {
    h.db._set(`${C}/classworkSuspendedDays/${DAY}`, { date: DAY, reason: "College Day", people: {}, version: 1 }, false);
    expect(await (await campusLocation()).json()).toMatchObject({ campusLocation: UNIT_AREA, lateAfter: "23:59", unitName: "Admission Hub" });
    h.session = { collegeId: "c1", uid: "u2", role: "PANEL_MEMBER" };
    expect(await (await campusLocation()).json()).toEqual({ campusLocation: COLLEGE_AREA, lateAfter: "23:59" });
  });
});

describe("Correct Attendance of a unit member", () => {
  const mark = (facultyId: string) => post(manual, { facultyId, date: DAY, checkIn: "09:55", reason: "Missed the scan" });

  it("the HOD is refused (the unit head corrects it); another faculty member is unchanged", async () => {
    h.session = { collegeId: "c1", uid: "hod1", role: "HOD" };
    const res = await mark("u1");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "WITH_UNIT_HEAD" });
    expect((await mark("u2")).status).toBe(200);
  });

  it("the Principal still can, and the unit's cut-off is stored", async () => {
    h.session = { collegeId: "c1", uid: "pr1", role: "PRINCIPAL" };
    h.db.docs.set(`${C}/users/u1`, { name: "Dr Rao", department: "CSE", role: "HOD" });
    expect((await mark("u1")).status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u1_${DAY}`)).toMatchObject({ checkIn: "09:55", lateAfter: "09:50", markedBy: "pr1" });
  });
});
