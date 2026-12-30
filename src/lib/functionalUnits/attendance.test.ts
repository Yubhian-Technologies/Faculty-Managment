import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// Functional Units, attendance: a member checks in at the UNIT's place and timings (sub-unit -> its main unit's);
// everyone else at their college's. The unit head corrects a member's day in the member's own college; the HOD can't.

const sent: { collegeId: string; to: string; message: string }[] = [];
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, collegeId: string, to: string, _t: string, _title: string, message: string) => { sent.push({ collegeId, to, message }); },
  batchNotify: async () => undefined,
  notifyRole: async () => undefined,
  getDepartmentHeadUids: async () => [],
}));
vi.mock("@/lib/attendance/attendanceWindow", async (importOriginal) => ({ ...(await importOriginal<object>()), isManualEditWindowOpen: () => true, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE: "closed" }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ isOnApprovedLeaveToday: async (_db: unknown, _c: string, uid: string) => uid === "uOnLeave" }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: vi.fn(async () => undefined), reverseLateCheckIn: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn(async () => undefined) }));

import { attendanceSettingsFor, clearUnitSettingsCache, personEndTime, personLateAfter, UNIT_AREA_MISSING, COLLEGE_AREA_MISSING } from "./attendanceSettings";
import { correctUnitAttendance, unitMonth } from "./unitAttendance";
import { staffActor } from "./server";

let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
const UNIT_AREA = { shape: "circle", latitude: 16.56, longitude: 81.52, radiusMeters: 120 };
const VWU_AREA = { shape: "circle", latitude: 16.6, longitude: 81.6, radiusMeters: 400 };
const head = (uid: string, collegeId: string, name: string) => ({ uid, collegeId, collegeName: collegeId, facultyId: `f-${uid}`, name, department: "X" });
const actor = (uid: string, collegeId: string) => staffActor(db, { uid, role: "PANEL_MEMBER", collegeId });

function world() {
  clearUnitSettingsCache();
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L", campusLocation: VWU_AREA });
  fake.seed("colleges/VIT", { name: "VIT", code: "VIT", locationId: "L" });
  fake.seed("colleges/VWU/settings/attendanceTimings", { startTime: "09:00", graceMinutes: 5, endTime: "16:30" });
  fake.seed("locations/L/functionalUnits/M", {
    locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, head: head("hMain", "VIT", "SITA"), version: 1,
    timings: { startTime: "09:30", graceMinutes: 10, endTime: "17:30" }, campusLocation: UNIT_AREA,
  });
  fake.seed("locations/L/functionalUnits/S", { locationId: "L", name: "Outreach", code: "OR", parentId: "M", active: true, head: head("hSub", "VWU", "KIRAN"), version: 1 });
  const member = (c: string, uid: string, unitId: string, parentId: string | null, role = "MEMBER") =>
    fake.seed(`colleges/${c}/functionalUnitOf/${uid}`, { personKey: uid, locationId: "L", active: { unitId, unitName: unitId, parentId, role, since: "2026-12-01" } });
  member("VWU", "uRavi", "M", null);
  member("VWU", "uMeena", "S", "M");
  member("VWU", "uOnLeave", "M", null);
  member("VWU", "hSub", "S", "M", "HEAD");
  member("VIT", "hMain", "M", null, "HEAD");
  fake.seed("locations/L/functionalUnitMembers/M__VWU__F_fRavi", { locationId: "L", unitId: "M", unitName: "Admission Hub", active: true, from: "2026-12-01", requestId: "r1",
    person: { kind: "FACULTY", collegeId: "VWU", collegeName: "VWU", recordId: "fRavi", uid: "uRavi", name: "RAVI", department: "CSE" } });
  fake.seed("locations/L/functionalUnitMembers/S__VWU__F_fMeena", { locationId: "L", unitId: "S", unitName: "Outreach", active: true, from: "2026-12-01", requestId: "r2",
    person: { kind: "FACULTY", collegeId: "VWU", collegeName: "VWU", recordId: "fMeena", uid: "uMeena", name: "MEENA", department: "ECE" } });
  for (const [c, uid, name, role] of [["VIT", "hMain", "SITA", "PANEL_MEMBER"], ["VWU", "hSub", "KIRAN", "PANEL_MEMBER"], ["VWU", "uRavi", "RAVI", "PANEL_MEMBER"],
    ["VWU", "uMeena", "MEENA", "PANEL_MEMBER"], ["VWU", "uOnLeave", "LATHA", "PANEL_MEMBER"], ["VWU", "uPlain", "PLAIN", "PANEL_MEMBER"]]) {
    fake.seed(`colleges/${c}/users/${uid}`, { name, role, department: "CSE" });
  }
}

beforeEach(() => { sent.length = 0; world(); });

describe("functional units: where and when a member checks in", () => {
  it("a member: the unit's place, cut-off and closing time", async () => {
    const s = await attendanceSettingsFor(db, "VWU", "uRavi");
    expect(s.unit).toMatchObject({ id: "M", name: "Admission Hub" });
    expect(s.campusLocation).toEqual(UNIT_AREA);
    expect([s.lateAfter, s.endTime]).toEqual(["09:40", "17:30"]);
    expect(await s.forenoonLateAfter()).toBe("13:10");
    expect(await personLateAfter(db, "VWU", "uRavi")).toBe("09:40");
    expect(await personEndTime(db, "VWU", "uRavi")).toBe("17:30");
  });

  it("a sub-unit member (and its head): the main unit's", async () => {
    for (const uid of ["uMeena", "hSub"]) {
      const s = await attendanceSettingsFor(db, "VWU", uid);
      expect(s.unit?.id).toBe("S");
      expect(s.campusLocation).toEqual(UNIT_AREA);
      expect(s.lateAfter).toBe("09:40");
    }
  });

  it("not in a unit: the college's, exactly as before", async () => {
    const s = await attendanceSettingsFor(db, "VWU", "uPlain");
    expect(s.unit).toBeNull();
    expect(s.campusLocation).toEqual(VWU_AREA);
    expect([s.lateAfter, s.endTime]).toEqual(["09:05", "16:30"]);
    expect(s.areaMissingMessage).toBe(COLLEGE_AREA_MISSING);
    expect(await personLateAfter(db, "VWU", "uPlain")).toBe("09:05");
  });

  it("a unit with no place set: refused with the unit's message (never the college's area); no timings: the college's", async () => {
    fake.seed("locations/L/functionalUnits/M", { locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, head: head("hMain", "VIT", "SITA"), version: 2 });
    clearUnitSettingsCache();
    const s = await attendanceSettingsFor(db, "VWU", "uRavi");
    expect(s.campusLocation).toBeNull();
    expect(s.areaMissingMessage).toBe(UNIT_AREA_MISSING("Admission Hub"));
    expect(s.lateAfter).toBe("09:05");
  });

  it("a closed unit (or closed main unit): back to the college's", async () => {
    fake.seed("locations/L/functionalUnits/M", { locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: false, head: null, version: 2, campusLocation: UNIT_AREA });
    clearUnitSettingsCache();
    expect((await attendanceSettingsFor(db, "VWU", "uRavi")).unit).toBeNull();
    expect((await attendanceSettingsFor(db, "VWU", "uMeena")).unit).toBeNull();
  });
});

describe("functional units: the head corrects a member's attendance", () => {
  const body = (over: Record<string, unknown> = {}) => ({ collegeId: "VWU", uid: "uRavi", date: "2026-12-04", checkIn: "09:50", reason: "Was at the admission camp", ...over });

  it("the main head (VIT) marks a VWU member's day in VWU, with the UNIT's cut-off", async () => {
    const out = await correctUnitAttendance(db, await actor("hMain", "VIT"), body(), new Date("2026-12-10T06:00:00Z"));
    expect(out.record).toMatchObject({ status: "PRESENT", source: "MANUAL", checkIn: "09:50", lateAfter: "09:40", markedBy: "hMain", remarks: "Was at the admission camp" });
    expect(fake.read("colleges/VWU/attendanceRecords/uRavi_2026-12-04")).toBeTruthy();
    expect(fake.read("colleges/VIT/attendanceRecords/uRavi_2026-12-04")).toBeUndefined();
    expect(sent).toEqual([expect.objectContaining({ collegeId: "VWU", to: "uRavi", message: expect.stringContaining("Your unit head (SITA, Admission Hub)") })]);
  });

  it("the sub-unit head corrects their member; the main head too; nobody else", async () => {
    await expect(correctUnitAttendance(db, await actor("hSub", "VWU"), body({ uid: "uMeena" }), new Date("2026-12-10T06:00:00Z"))).resolves.toBeTruthy();
    await expect(correctUnitAttendance(db, await actor("hMain", "VIT"), body({ uid: "uMeena", checkIn: "09:00" }), new Date("2026-12-10T06:00:00Z"))).resolves.toBeTruthy();
    await expect(correctUnitAttendance(db, await actor("hSub", "VWU"), body(), new Date("2026-12-10T06:00:00Z"))).rejects.toMatchObject({ status: 403 });
    await expect(correctUnitAttendance(db, await actor("uPlain", "VWU"), body(), new Date("2026-12-10T06:00:00Z"))).rejects.toMatchObject({ status: 403 });
    await expect(correctUnitAttendance(db, await actor("hMain", "VIT"), body({ uid: "uPlain" }), new Date("2026-12-10T06:00:00Z"))).rejects.toMatchObject({ status: 403 });
  });

  it("refuses a future date, approved leave, a missing reason and bad times", async () => {
    const a = await actor("hMain", "VIT");
    const now = new Date("2026-12-10T06:00:00Z");
    await expect(correctUnitAttendance(db, a, body({ date: "2026-12-11" }), now)).rejects.toThrow(/future/);
    await expect(correctUnitAttendance(db, a, body({ uid: "uOnLeave" }), now)).rejects.toMatchObject({ status: 409 });
    await expect(correctUnitAttendance(db, a, body({ reason: " " }), now)).rejects.toThrow(/reason/);
    await expect(correctUnitAttendance(db, a, body({ checkIn: "9.50" }), now)).rejects.toThrow(/HH:MM/);
    await expect(correctUnitAttendance(db, a, body({ checkIn: "", checkOut: "" }), now)).rejects.toThrow(/check-in time/);
  });
});

describe("functional units: the month", () => {
  it("one row per faculty member of the unit and its sub-units, from their own college", async () => {
    // Everyone on a roster has a record: a member whose record is gone (deleted) is not listed.
    for (const [c, id] of [["VWU", "fMeena"], ["VWU", "f-hSub"], ["VIT", "f-hMain"]]) fake.seed(`colleges/${c}/facultyMembers/${id}`, {});
    fake.seed("colleges/VWU/facultyMembers/fRavi", { userUid: "uRavi", faceRegisteredAt: Timestamp.fromDate(new Date("2026-11-01T00:00:00Z")) });
    fake.seed("colleges/VWU/attendanceRecords/uRavi_2026-12-04", { facultyId: "uRavi", status: "PRESENT", checkIn: "09:50", checkOut: "17:40", lateAfter: "09:40", date: Timestamp.fromDate(new Date("2026-12-03T18:30:00Z")), dateKey: "2026-12-04" });
    const out = await unitMonth(db, await actor("hMain", "VIT"), "M", "2026-12", new Date("2026-12-10T06:00:00Z"));
    const names = out.rows.map((r) => r.facultyName).sort();
    expect(names).toEqual(["KIRAN", "MEENA", "RAVI"]);
    const ravi = out.rows.find((r) => r.facultyId === "uRavi")!;
    expect(ravi).toMatchObject({ collegeId: "VWU", unitName: "Admission Hub", present: 1, lateArrivals: 1 });
    await expect(unitMonth(db, await actor("uPlain", "VWU"), "M", "2026-12")).rejects.toMatchObject({ status: 403 });
    await expect(unitMonth(db, await actor("hMain", "VIT"), "M", "Dec")).rejects.toThrow(/month/);
  });
});
