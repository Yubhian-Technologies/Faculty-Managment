import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Check-in for classes (lib/attendance/checkInRule.ts) through POST (open) and PATCH (save / submit).

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  late: { ok: true } as Record<string, unknown>,
  notified: [] as unknown[],
  college: "c1",
  window: { ok: true } as Record<string, unknown>,
  leave: null as string | null,
  holiday: null as string | null,
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: h.college, uid: "u1", role: "PANEL_MEMBER" }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "f1", resolveSlotOwnerId: async () => "f1" }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => null, sectionsOffOn: async () => new Map() }));
vi.mock("@/lib/timetable/currentPeriod", () => ({
  checkFacultyPeriodWindow: async () => h.window,
  periodWindowMessage: () => "Attendance can only be marked for the current date.",
}));
vi.mock("@/lib/studentAttendance/lateMarkServer", () => ({
  checkLatePeriod: async () => h.late,
  notifyLateMark: async (...a: unknown[]) => { h.notified.push(a[2]); },
}));
vi.mock("@/lib/studentAttendance/labAllocation", () => ({ checkAllocatedAccess: async () => ({ ok: false }) }));
vi.mock("@/lib/students/labFacultyWindow", () => ({ loadLabWindows: async () => ({}), facultyActiveOn: () => true }));
vi.mock("@/lib/students/labBatchMode", () => ({ loadLabBatchModes: async () => ({}), effectiveLabBatch: () => undefined }));
vi.mock("@/lib/studentAttendance/labClash", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/labClash")>("@/lib/studentAttendance/labClash")),
  findLabClash: async () => [],
}));
vi.mock("@/lib/students/sectionRosterCache", () => ({ fetchSectionStudentsCached: async () => [{ id: "s1", rollNumber: "1", name: "A" }] }));
vi.mock("@/lib/studentAttendance/academicYearWindow", () => ({ resolveAcademicYearForDate: async () => "2026-27" }));
vi.mock("@/lib/leave/periodCoverage", () => ({ resolveSubstituteSlotsForDate: async () => new Map() }));
vi.mock("@/lib/studentAttendance/dayTally", () => ({ applyTallyDeltaInTx: () => {} }));
vi.mock("@/lib/studentAttendance/onDuty", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/onDuty")>("@/lib/studentAttendance/onDuty")),
  loadOnDutyDay: async () => null,
}));

vi.mock("@/lib/leave/leaveStatusToday", () => ({ approvedLeavePartOn: async () => h.leave }));
vi.mock("@/lib/leave/holidaysCount", () => ({ facultyDepartmentOf: async () => "CSE", getHolidayNameForDate: async () => h.holiday }));
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => false }));

import { POST } from "./route";
import { PATCH } from "./[id]/route";
import { istDateKey } from "@/lib/attendance/istTime";

const TODAY = istDateKey(new Date());
const C = "colleges/c1";
const ID = `a1_${TODAY}_2`;
const req = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const open = (extra: Record<string, unknown> = {}) => POST(req({ assignmentId: "a1", date: TODAY, periodNumber: 2, ...extra }));
const submit = () => PATCH(req({ entries: [{ studentId: "s1", status: "PRESENT" }], classNotes: "Unit 2", submit: true }, "PATCH"), { params: Promise.resolve({ id: ID }) });
const stored = () => h.db.get(`${C}/studentAttendance/${ID}`) as Record<string, unknown> | undefined;
const record = (v: Record<string, unknown>) => h.db.docs.set(`${C}/attendanceRecords/u1_${TODAY}`, v);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.college = "c1";
  h.leave = null;
  h.holiday = null;
  h.window = { ok: true, slot: { periodNumber: 2 }, startTime: "10:00", endTime: "10:50" };
  h.late = { ok: true, slot: { periodNumber: 2 }, startTime: "10:00", endTime: "10:50", notCheckedIn: true };
  h.db = new FakeFirestore({
    [`${C}/settings/attendancePosting`]: { requireCheckIn: true },
    [`colleges/c2/settings/attendancePosting`]: {},
    [`colleges/c2/teachingAssignments/a1`]: { facultyId: "f1", facultyName: "Dr Rao", sectionId: "sec1", subjectId: "sub1", subjectName: "Physics", subjectCode: "PH1", timetableSemester: 1 },
    [`colleges/c2/sections/sec1`]: { department: "CSE", name: "A", year: 2, courseId: "btech" },
    [`${C}/teachingAssignments/a1`]: { facultyId: "f1", facultyName: "Dr Rao", sectionId: "sec1", subjectId: "sub1", subjectName: "Physics", subjectCode: "PH1", timetableSemester: 1 },
    [`${C}/sections/sec1`]: { department: "CSE", name: "A", year: 2, courseId: "btech" },
  });
});

describe("Check-in for classes", () => {
  it("off for the college: opens without a check-in, as before", async () => {
    h.college = "c2";
    expect((await open()).status).toBe(201);
  });

  it("not checked in: refused with CHECK_IN_REQUIRED, nothing created", async () => {
    const res = await open();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("CHECK_IN_REQUIRED");
    expect(stored()).toBeUndefined();
  });

  it("on approved whole-day leave: refused as leave", async () => {
    h.leave = "FULL";
    const res = await open();
    expect(((await res.json()) as { code: string }).code).toBe("ON_LEAVE");
  });

  it("a holiday for their department (can't check in) asks nothing", async () => {
    h.holiday = "Branch Day";
    expect((await open()).status).toBe(201);
  });

  it("checked in: opens and submits", async () => {
    record({ checkIn: "09:00", status: "PRESENT" });
    expect((await open()).status).toBe(201);
    expect((await submit()).status).toBe(200);
    expect(stored()!.status).toBe("SUBMITTED");
  });

  it("marked Present by the HOD (no check-in) counts", async () => {
    record({ status: "PRESENT", source: "MANUAL" });
    expect((await open()).status).toBe(201);
  });

  it("a draft can't be submitted once the record shows a check-out before the class", async () => {
    record({ checkIn: "09:00", status: "PRESENT" });
    expect((await open()).status).toBe(201);
    record({ checkIn: "09:00", checkOut: "09:30", status: "PRESENT" });
    const res = await submit();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("CHECKED_OUT");
    expect(stored()!.status).toBe("DRAFT");
  });

  it("Late Marking a day they weren't present is refused", async () => {
    h.window = { ok: false, reason: "WRONG_DATE" };
    const res = await open({ lateMark: { reason: "Network down" } });
    expect(res.status).toBe(403);
    expect(stored()).toBeUndefined();
  });

  it("an offline mark syncs only if they checked in that day", async () => {
    h.window = { ok: true, slot: { periodNumber: 2 }, startTime: "10:00", endTime: "10:50" };
    const offline = { offline: { markedAt: new Date().toISOString() } };
    expect((await open(offline)).status).toBe(403);
    record({ checkIn: "09:00", checkOut: "09:30", status: "PRESENT" });
    // Marked on the phone earlier: presence alone (the check-out time doesn't refuse it).
    expect((await open(offline)).status).toBe(201);
  });
});
