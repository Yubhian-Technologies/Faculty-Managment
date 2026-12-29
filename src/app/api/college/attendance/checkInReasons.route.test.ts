import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { EMBEDDING_LENGTH } from "@/lib/attendance/faceThreshold";
import { clearUnitSettingsCache } from "@/lib/functionalUnits/attendanceSettings";
import { MISSED_CHECKOUT_REMARK } from "@/lib/attendance/closeMissedCheckouts";
import { NOT_CHECKED_OUT_REMARK } from "@/lib/attendance/pendingDay";

// The reason step of a check-in (was Forgot Check-Out): at the next check-in the person gives a reason for each day
// of the correction window they checked in on and never checked out. Each becomes an attendance regularization; the
// day stays Not Checked Out until the HOD (or, for a unit member, the unit head) decides it like any other.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: null as null | { collegeId: string; uid: string; role: string },
  notes: [] as { to: string; type: string }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!h.session || (roles.length && !roles.includes(h.session.role))) throw new Error("UNAUTHORIZED");
    return h.session;
  },
  requireRole: async () => {
    if (!h.session) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/attendance/workingDays", () => ({
  isWorkingDayForRole: async () => true,
  // Every Monday-Saturday is a working day.
  getWorkingDayWeightsForRole: async (_db: unknown, _c: string, from: Date, to: Date) => {
    const out = new Map<string, number>();
    for (let t = from.getTime(); t <= to.getTime(); t += 86_400_000) {
      const key = new Date(t + 5.5 * 3_600_000).toISOString().slice(0, 10);
      if (new Date(`${key}T00:00:00Z`).getUTCDay() !== 0) out.set(key, 1);
    }
    return out;
  },
}));
vi.mock("@/lib/leave/holidaysCount", () => ({ getHolidayNameForDate: async () => null, facultyDepartmentOf: async () => "", holidayNamesByDepartment: async () => () => new Map() }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async () => false, approvedLeavePartOn: async () => null }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => undefined }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {}, reverseLateCheckIn: async () => {} }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({}), facultyManageableDepartmentNames: () => ["CSE"],
  canHodEditDepartment: () => true, canHodManageFacultyDepartment: () => true,
}));
vi.mock("@/lib/faculty/officeOnly", () => ({
  officeOnlySetOrNone: async () => ({ facultyIds: new Set(), uids: new Set() }),
  officeOnlyBlock: async () => null,
}));
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, to: string, type: string) => { h.notes.push({ to, type }); },
  batchNotify: async (_db: unknown, _c: string, to: string[], type: string) => { to.forEach((u) => h.notes.push({ to: u, type })); },
  notifyRole: async (_db: unknown, _c: string, to: string, type: string) => { h.notes.push({ to: `role:${to}`, type }); },
  getDepartmentHeadUids: async () => ["hod1"],
}));

import { POST as checkIn } from "./check-in/route";
import { GET as regGet } from "./regularizations/route";
import { POST as regPost } from "./regularizations/[id]/route";
import { actOnUnitRegularization, unitRegularizationInbox } from "@/lib/functionalUnits/regularizations";

const C = "colleges/c1";
// Wednesday 2026-10-07, 09:00 IST (on time).
const NOW = new Date("2026-10-07T03:30:00Z").getTime();
const base = (v: number) => Array.from({ length: EMBEDDING_LENGTH }, () => v);
const AREA = { shape: "circle", latitude: 17.0, longitude: 82.0, radiusMeters: 300 };
const UNIT_AREA = { shape: "circle", latitude: 17.2, longitude: 82.2, radiusMeters: 200 };
const json = (handler: (r: Request) => Promise<Response>, body: Record<string, unknown>) =>
  handler(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const get = (q: string) => regGet(new Request(`http://localhost/x${q}`));
const decide = (id: string, body: Record<string, unknown>) =>
  regPost(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const scan = (over: Record<string, unknown> = {}) => ({ latitude: 17.0001, longitude: 82.0001, accuracy: 15, faceDescriptor: base(0), capturedAt: Date.now() - 3_000, ...over });
const missed = (uid: string, day: string, over: Record<string, unknown> = {}) => ({
  collegeId: "c1", facultyId: uid, date: new Date(`${day}T00:00:00+05:30`), dateKey: day, status: "PRESENT", checkIn: "09:02", ...over,
});
const as = (uid: string, role: string) => { h.session = { collegeId: "c1", uid, role }; };
const PRESENT = { outcome: "PRESENT", checkIn: "09:02", checkOut: "17:00", remarks: "" };

beforeEach(() => {
  clearUnitSettingsCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.notes = [];
  as("u2", "PANEL_MEMBER");
  h.db = new FakeFirestore({
    [C]: { campusLocation: AREA, locationId: "L", name: "VWU" },
    "colleges/c2": { locationId: "L", name: "VIT" },
    [`${C}/users/u1`]: { name: "Dr Unit", department: "CSE", role: "PANEL_MEMBER" },
    [`${C}/users/u2`]: { name: "Dr Plain", department: "CSE", role: "PANEL_MEMBER" },
    [`${C}/users/u3`]: { name: "Dr Older", department: "CSE", role: "PANEL_MEMBER" },
    [`${C}/users/hod1`]: { name: "Dr HOD", role: "HOD", department: "CSE" },
    [`${C}/facultyMembers/f1`]: { userUid: "u1", faceEmbedding: base(0) },
    [`${C}/facultyMembers/f2`]: { userUid: "u2", faceEmbedding: base(0) },
    [`${C}/attendanceRecords/u2_2026-10-05`]: missed("u2", "2026-10-05"),
    [`${C}/attendanceRecords/u2_2026-10-06`]: missed("u2", "2026-10-06", { status: "ABSENT", remarks: MISSED_CHECKOUT_REMARK }),
    [`${C}/attendanceRecords/u2_2026-10-02`]: missed("u2", "2026-10-02", { checkOut: "17:00" }),
    [`${C}/attendanceRecords/u2_2026-09-24`]: missed("u2", "2026-09-24"),
    [`${C}/attendanceRecords/u1_2026-10-06`]: missed("u1", "2026-10-06"),
    // Sent through the older Forgot Check-Out step and still waiting.
    [`${C}/attendanceRecords/u3_2026-10-05`]: missed("u3", "2026-10-05", { status: "ABSENT", missedCheckOut: true, forgotCheckOut: { status: "PENDING", reason: "Exam duty" } }),
    [`${C}/forgotCheckOuts/u3_2026-10-05`]: { uid: "u3", name: "Dr Older", department: "CSE", role: "PANEL_MEMBER", officeOnly: false, unitRoute: null, date: "2026-10-05", checkIn: "09:02", reason: "Exam duty", status: "PENDING", submittedAt: new Date(NOW - 86_400_000) },
    [`${C}/functionalUnitOf/u1`]: { personKey: "u1", locationId: "L", active: { unitId: "M", unitName: "Admission Hub", parentId: null, role: "MEMBER", since: "2026-10-01" } },
    "locations/L/functionalUnits/M": {
      locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, version: 1,
      head: { uid: "head1", collegeId: "c2", collegeName: "VIT", facultyId: "fh", name: "SITA", department: "X" },
      timings: { startTime: "09:30", graceMinutes: 20 }, campusLocation: UNIT_AREA,
    },
  });
});
afterEach(() => vi.useRealTimers());

const REASONS = { "2026-10-05": "Left early for a university meeting", "2026-10-06": "Phone battery died" };

describe("check-in asks for the missed check-outs first", () => {
  it("lists the open cycle's days with no check-out (not a closed cycle's, not a day with a check-out)", async () => {
    const body = await (await get("?view=check-in")).json();
    expect(body.days.map((d: { date: string }) => d.date)).toEqual(["2026-10-05", "2026-10-06"]);
  });

  it("refuses the check-in without a reason for every day, and records nothing", async () => {
    const res = await json(checkIn, scan({ forgotCheckOutReasons: { "2026-10-05": "Meet" } }));
    expect(res.status).toBe(400);
    const b = await res.json();
    expect(b.code).toBe("FORGOT_CHECKOUT_REASON_REQUIRED");
    expect(b.days.map((d: { date: string }) => d.date)).toEqual(["2026-10-05", "2026-10-06"]); // "Meet" is too short
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-07`)).toBeUndefined();
  });

  it("with the reasons: checks in, each day becomes a regularization, stays Not Checked Out, the HOD is told", async () => {
    const res = await json(checkIn, scan({ forgotCheckOutReasons: REASONS }));
    expect(res.status).toBe(200);
    expect((await res.json()).forgotCheckOutSent).toEqual(["2026-10-05", "2026-10-06"]);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-07`)).toMatchObject({ status: "PRESENT", checkIn: "09:00" });
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-06`)).toMatchObject({ status: "NOT_CHECKED_OUT", remarks: NOT_CHECKED_OUT_REMARK, missedCheckOut: true });
    expect(h.db.get(`${C}/attendanceRegularizations/u2_2026-10-05`)).toMatchObject({
      uid: "u2", date: "2026-10-05", kind: "NOT_CHECKED_OUT", checkIn: "09:02", approver: "HOD", via: "CHECK_IN",
      ask: { type: "REASON", reason: REASONS["2026-10-05"] }, status: "PENDING", version: 1,
    });
    expect(h.db.get(`${C}/forgotCheckOuts/u2_2026-10-05`)).toBeUndefined();
    expect(h.notes).toContainEqual({ to: "hod1", type: "ATTENDANCE_REGULARIZATION_SENT" });
    expect((await (await get("?view=check-in")).json()).days).toEqual([]);
  });
});

describe("the HOD decides", () => {
  beforeEach(async () => {
    expect((await json(checkIn, scan({ forgotCheckOutReasons: REASONS }))).status).toBe(200);
    as("hod1", "HOD");
  });

  it("sees the reasons from the check-in and an older Forgot Check-Out request in one inbox", async () => {
    const rows = (await (await get("?view=inbox")).json()).rows as { id: string; via?: string }[];
    expect(rows.map((r) => [r.id, r.via])).toEqual([
      ["u3_2026-10-05", "FORGOT_CHECK_OUT"], ["u2_2026-10-05", "CHECK_IN"], ["u2_2026-10-06", "CHECK_IN"],
    ]);
  });

  it("Present makes the day Present; deciding again is refused", async () => {
    const res = await decide("u2_2026-10-05", { action: "DECIDE", decision: PRESENT, version: 1 });
    expect(res.status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-05`)).toMatchObject({ status: "PRESENT", checkOut: "17:00", regularization: { outcome: "PRESENT" } });
    expect(h.db.get(`${C}/attendanceRegularizations/u2_2026-10-05`)).toMatchObject({ status: "DECIDED", via: "CHECK_IN", decision: { outcome: "PRESENT" } });
    expect(h.notes).toContainEqual({ to: "u2", type: "ATTENDANCE_REGULARIZATION_DECIDED" });
    expect((await decide("u2_2026-10-05", { action: "DECIDE", decision: PRESENT })).status).toBe(409);
  });

  it("an older Forgot Check-Out request: Loss of Pay closes it too", async () => {
    const res = await decide("u3_2026-10-05", { action: "DECIDE", decision: { outcome: "LOP", remarks: "No such duty" } });
    expect(res.status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u3_2026-10-05`)).toMatchObject({ status: "ABSENT", regularization: { outcome: "LOP" }, forgotCheckOut: { status: "REJECTED" } });
    expect(h.db.get(`${C}/forgotCheckOuts/u3_2026-10-05`)).toMatchObject({ status: "REJECTED", movedTo: "u3_2026-10-05" });
    expect(h.db.get(`${C}/attendanceRegularizations/u3_2026-10-05`)).toMatchObject({ status: "DECIDED", via: "FORGOT_CHECK_OUT" });
  });

  it("the faculty member can't decide their own", async () => {
    as("u2", "PANEL_MEMBER");
    expect((await decide("u2_2026-10-05", { action: "DECIDE", decision: PRESENT })).status).toBe(403);
  });
});

describe("a Functional Unit member: the unit head decides, the HOD can't", () => {
  beforeEach(async () => {
    as("u1", "PANEL_MEMBER");
    const res = await json(checkIn, scan({ latitude: 17.2001, longitude: 82.2001, forgotCheckOutReasons: { "2026-10-06": "Admissions ran late" } }));
    expect(res.status).toBe(200);
  });

  it("routes it to the unit head and refuses the HOD", async () => {
    expect(h.db.get(`${C}/attendanceRegularizations/u1_2026-10-06`)).toMatchObject({ approver: "UNIT_HEAD", unitRoute: { unitId: "M", headUid: "head1" } });
    expect(h.notes).toContainEqual({ to: "head1", type: "ATTENDANCE_REGULARIZATION_SENT" });

    as("hod1", "HOD");
    const rows = (await (await get("?view=inbox")).json()).rows as { id: string }[];
    expect(rows.map((r) => r.id)).not.toContain("u1_2026-10-06");
    expect((await decide("u1_2026-10-06", { action: "DECIDE", decision: PRESENT })).status).toBe(403);

    const head = { kind: "STAFF" as const, uid: "head1", name: "SITA", collegeId: "c2", locationId: "L", roles: ["PANEL_MEMBER"] };
    const stranger = { ...head, uid: "x9" };
    await expect(actOnUnitRegularization(h.db as never, stranger, "c1", "u1_2026-10-06", { action: "DECIDE", decision: PRESENT })).rejects.toThrow(/do not decide/);

    const inbox = await unitRegularizationInbox(h.db as never, head, null);
    expect(inbox.rows.map((r) => [r.id, r.collegeId])).toEqual([["u1_2026-10-06", "c1"]]);
    expect(Object.keys(inbox.leaveTypes)).toEqual(["c1"]);
    await actOnUnitRegularization(h.db as never, head, "c1", "u1_2026-10-06", { action: "DECIDE", decision: PRESENT });
    expect(h.db.get(`${C}/attendanceRecords/u1_2026-10-06`)).toMatchObject({ status: "PRESENT", remarks: expect.stringContaining("SITA (Unit Head, Admission Hub)") });
  });
});
