import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { EMBEDDING_LENGTH } from "@/lib/attendance/faceThreshold";
import { clearUnitSettingsCache } from "@/lib/functionalUnits/attendanceSettings";
import { MISSED_CHECKOUT_REMARK, closeMissedCheckouts } from "@/lib/attendance/closeMissedCheckouts";
import { FORGOT_PENDING_REMARK } from "@/lib/attendance/forgotCheckOut";

// Forgot Check-Out: at the next check-in the person gives a reason for each day of this month they checked in on and
// never checked out; the day stays Absent until the HOD (or, for a unit member, the unit head) accepts - then Present.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: null as null | { collegeId: string; uid: string; role: string },
  notes: [] as { to: string; type: string; title: string }[],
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
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => true }));
vi.mock("@/lib/leave/holidaysCount", () => ({ getHolidayNameForDate: async () => null, facultyDepartmentOf: async () => "" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async () => false, approvedLeavePartOn: async () => null }));
vi.mock("@/lib/attendance/checkInPermission", () => ({ resolveCheckInPermission: async () => undefined }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {}, reverseLateCheckIn: async () => {} }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({}), facultyManageableDepartmentNames: () => ["CSE"],
  canHodEditDepartment: () => true, canHodManageFacultyDepartment: () => true,
}));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlySetOrNone: async () => ({ facultyIds: new Set(), uids: new Set() }) }));
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, to: string, type: string, title: string) => { h.notes.push({ to, type, title }); },
  notifyRole: async (_db: unknown, _c: string, to: string, type: string, title: string) => { h.notes.push({ to: `role:${to}`, type, title }); },
  getDepartmentHeadUids: async () => ["hod1"],
}));

import { POST as checkIn } from "./check-in/route";
import { GET as forgotGet, POST as forgotPost } from "./forgot-check-out/route";
import { decideUnitForgot, unitForgotInbox } from "@/lib/functionalUnits/forgotCheckOut";

const C = "colleges/c1";
// Wednesday 2026-10-07, 09:00 IST (on time).
const NOW = new Date("2026-10-07T03:30:00Z").getTime();
const base = (v: number) => Array.from({ length: EMBEDDING_LENGTH }, () => v);
const AREA = { shape: "circle", latitude: 17.0, longitude: 82.0, radiusMeters: 300 };
const UNIT_AREA = { shape: "circle", latitude: 17.2, longitude: 82.2, radiusMeters: 200 };
const json = (handler: (r: Request) => Promise<Response>, body: Record<string, unknown>) =>
  handler(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const get = (q = "") => forgotGet(new Request(`http://localhost/x${q}`));
const scan = (over: Record<string, unknown> = {}) => ({ latitude: 17.0001, longitude: 82.0001, accuracy: 15, faceDescriptor: base(0), capturedAt: Date.now() - 3_000, ...over });
const missed = (uid: string, day: string, over: Record<string, unknown> = {}) => ({
  collegeId: "c1", facultyId: uid, date: new Date(`${day}T00:00:00+05:30`), dateKey: day, status: "PRESENT", checkIn: "09:02", ...over,
});
const as = (uid: string, role: string) => { h.session = { collegeId: "c1", uid, role }; };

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
    [`${C}/users/hod1`]: { name: "Dr HOD", role: "HOD", department: "CSE" },
    [`${C}/facultyMembers/f1`]: { userUid: "u1", faceEmbedding: base(0) },
    [`${C}/facultyMembers/f2`]: { userUid: "u2", faceEmbedding: base(0) },
    [`${C}/attendanceRecords/u2_2026-10-05`]: missed("u2", "2026-10-05"),
    [`${C}/attendanceRecords/u2_2026-10-06`]: missed("u2", "2026-10-06", { status: "ABSENT", remarks: MISSED_CHECKOUT_REMARK }),
    [`${C}/attendanceRecords/u2_2026-10-02`]: missed("u2", "2026-10-02", { checkOut: "17:00" }),
    [`${C}/attendanceRecords/u2_2026-09-30`]: missed("u2", "2026-09-30"),
    [`${C}/attendanceRecords/u1_2026-10-06`]: missed("u1", "2026-10-06"),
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

describe("check-in asks for the forgotten check-outs first", () => {
  it("lists this month's days with no check-out (not last month's, not a day with a check-out)", async () => {
    const body = await (await get("?mine=1")).json();
    expect(body.days.map((d: { date: string }) => d.date)).toEqual(["2026-10-05", "2026-10-06"]);
  });

  it("refuses the check-in without a reason for every day, and records nothing", async () => {
    const res = await json(checkIn, scan({ forgotCheckOutReasons: { "2026-10-05": "Meeting" } }));
    expect(res.status).toBe(400);
    const b = await res.json();
    expect(b.code).toBe("FORGOT_CHECKOUT_REASON_REQUIRED");
    expect(b.days.map((d: { date: string }) => d.date)).toEqual(["2026-10-06"]);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-07`)).toBeUndefined();
  });

  it("with the reasons: checks in, the days stay Absent tagged waiting, the HOD is told, never asked again", async () => {
    const res = await json(checkIn, scan({ forgotCheckOutReasons: REASONS }));
    expect(res.status).toBe(200);
    expect((await res.json()).forgotCheckOutSent).toEqual(["2026-10-05", "2026-10-06"]);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-07`)).toMatchObject({ status: "PRESENT", checkIn: "09:00" });
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-05`)).toMatchObject({
      status: "ABSENT", remarks: FORGOT_PENDING_REMARK, missedCheckOut: true,
      forgotCheckOut: { status: "PENDING", reason: REASONS["2026-10-05"] },
    });
    expect(h.db.get(`${C}/forgotCheckOuts/u2_2026-10-06`)).toMatchObject({ uid: "u2", status: "PENDING", date: "2026-10-06", checkIn: "09:02", unitRoute: null });
    expect(h.notes).toContainEqual({ to: "hod1", type: "FORGOT_CHECKOUT", title: "Forgot Check-Out" });
    expect((await (await get("?mine=1")).json()).days).toEqual([]);
  });
});

describe("the HOD decides", () => {
  beforeEach(async () => {
    expect((await json(checkIn, scan({ forgotCheckOutReasons: REASONS }))).status).toBe(200);
    as("hod1", "HOD");
  });

  it("accept makes the day Present, and the missed check-out rule never closes it again", async () => {
    const list = (await (await get()).json()).requests;
    expect(list.map((r: { id: string; canDecide: boolean }) => [r.id, r.canDecide])).toEqual([["u2_2026-10-06", true], ["u2_2026-10-05", true]]);
    const res = await json(forgotPost, { ids: ["u2_2026-10-05"], action: "ACCEPT" });
    expect(await res.json()).toEqual({ decided: ["u2_2026-10-05"], failed: [] });
    const rec = h.db.get(`${C}/attendanceRecords/u2_2026-10-05`)!;
    expect(rec).toMatchObject({ status: "PRESENT", remarks: "Check-out not recorded - reason accepted by Dr HOD (HOD)", forgotCheckOut: { status: "ACCEPTED" } });
    expect(h.notes).toContainEqual({ to: "u2", type: "FORGOT_CHECKOUT", title: "Forgot Check-Out Accepted" });

    const row = { ...rec, ref: h.db.collection("colleges").doc("c1").collection("attendanceRecords").doc("u2_2026-10-05"), resolvedDate: rec.date as Date } as never;
    await closeMissedCheckouts(h.db as never, [row]);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-05`)).toMatchObject({ status: "PRESENT" });

    const again = await json(forgotPost, { ids: ["u2_2026-10-05"], action: "ACCEPT" });
    expect(again.status).toBe(409);
  });

  it("reject needs a remark and keeps the day Absent", async () => {
    expect((await json(forgotPost, { ids: ["u2_2026-10-06"], action: "REJECT" })).status).toBe(400);
    expect((await json(forgotPost, { ids: ["u2_2026-10-06"], action: "REJECT", remark: "No such meeting" })).status).toBe(200);
    expect(h.db.get(`${C}/attendanceRecords/u2_2026-10-06`)).toMatchObject({ status: "ABSENT", forgotCheckOut: { status: "REJECTED", remark: "No such meeting" } });
    expect(h.db.get(`${C}/forgotCheckOuts/u2_2026-10-06`)).toMatchObject({ status: "REJECTED", decidedByUid: "hod1" });
  });

  it("the faculty member can't decide their own", async () => {
    as("u2", "PANEL_MEMBER");
    expect((await json(forgotPost, { ids: ["u2_2026-10-05"], action: "ACCEPT" })).status).toBe(401);
  });
});

describe("a Functional Unit member: the unit head decides, the HOD only views", () => {
  beforeEach(async () => {
    as("u1", "PANEL_MEMBER");
    const res = await json(checkIn, scan({ latitude: 17.2001, longitude: 82.2001, forgotCheckOutReasons: { "2026-10-06": "Admissions ran late" } }));
    expect(res.status).toBe(200);
  });

  it("routes it to the unit head and refuses the HOD", async () => {
    expect(h.db.get(`${C}/forgotCheckOuts/u1_2026-10-06`)).toMatchObject({ unitRoute: { unitId: "M", headUid: "head1" } });
    expect(h.notes).toContainEqual({ to: "head1", type: "FORGOT_CHECKOUT", title: "Forgot Check-Out" });

    as("hod1", "HOD");
    const list = (await (await get()).json()).requests as { id: string; canDecide: boolean; unitName: string }[];
    expect(list.find((r) => r.id === "u1_2026-10-06")).toMatchObject({ canDecide: false, unitName: "Admission Hub" });
    expect((await json(forgotPost, { ids: ["u1_2026-10-06"], action: "ACCEPT" })).status).toBe(403);

    const head = { kind: "STAFF" as const, uid: "head1", name: "SITA", collegeId: "c2", locationId: "L", roles: ["PANEL_MEMBER"] };
    const inbox = await unitForgotInbox(h.db as never, head, null);
    expect(inbox.map((r) => [r.id, r.collegeId, r.canDecide])).toEqual([["u1_2026-10-06", "c1", true]]);
    await decideUnitForgot(h.db as never, head, "c1", "u1_2026-10-06", { action: "ACCEPT" });
    expect(h.db.get(`${C}/attendanceRecords/u1_2026-10-06`)).toMatchObject({
      status: "PRESENT", remarks: "Check-out not recorded - reason accepted by SITA (Unit Head, Admission Hub)",
    });

    const stranger = { ...head, uid: "x9" };
    await expect(decideUnitForgot(h.db as never, stranger, "c1", "u1_2026-10-06", { action: "ACCEPT" })).rejects.toThrow(/do not have access/);
  });
});
