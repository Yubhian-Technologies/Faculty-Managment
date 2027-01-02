import { describe, expect, it, vi } from "vitest";

vi.mock("./attendance", () => ({
  OfficeAttendanceError: class extends Error { constructor(m: string, readonly status = 400) { super(m); } },
  headedStaff: async () => [
    { uid: "a", name: "Asha", designation: "Library Assistant", unit: "Library" },
    { uid: "b", name: "Bala", designation: "Attender", unit: "Library" },
  ],
  unitDay: async () => ({ rows: [
    { uid: "a", name: "Asha", designation: "Library Assistant", unit: "Library", status: "PRESENT", checkIn: "07:40", late: true },
    { uid: "b", name: "Bala", designation: "Attender", unit: "Library", status: "" },
  ] }),
}));
vi.mock("./server", () => ({
  loadUnitConfigs: async () => ({ Library: { shifts: [{ id: "eve", name: "Evening", startTime: "14:00", endTime: "20:00", graceMinutes: 5 }], shiftOf: { b: "eve" } } }),
}));
vi.mock("@/lib/functionalUnits/attendanceSettings", () => ({ unitAttendanceSource: async () => null }));
vi.mock("@/lib/attendance/attendanceTimingsServer", () => ({ loadAttendanceTimings: async () => ({ startTime: "08:00", graceMinutes: 10, endTime: "16:30" }) }));
vi.mock("@/lib/leave/holidaysCount", () => ({ holidayNamesByDepartment: async () => () => new Map() }));
vi.mock("@/lib/attendance/workingDays", () => ({ isWorkingDayForRole: async () => false }));

import type { Firestore } from "firebase-admin/firestore";
import { unitDashboard } from "./dashboard";
import { dayState, summarizeDay, type DayStateInput } from "./dashboardSummary";

const leave = (id: string, uid: string, from: string, to: string, extra: Record<string, unknown> = {}) =>
  ({ id, data: () => ({ uid, fromDate: from, toDate: to, totalDays: 1, leaveTypeCode: "CL", status: "APPROVED", ...extra }) });
const db = (docs: ReturnType<typeof leave>[]) =>
  ({ collection: () => ({ doc: () => ({ collection: () => ({ where: () => ({ get: async () => ({ docs }) }) }) }) }) }) as unknown as Firestore;

const head = { uid: "h", collegeId: "c", name: "Head" };
const noon = new Date("2027-01-04T06:30:00Z"); // Monday 12:00 in India

describe("unitDashboard", () => {
  it("gives each person their own timings and does not count a later shift as missing", async () => {
    const out = await unitDashboard(db([]), head, "2027-01-04", noon);
    expect(out.rows[0].timing).toEqual({ label: "College Timings", start: "08:00", end: "16:30" });
    expect(out.rows[1]).toMatchObject({ timing: { label: "Evening", start: "14:00" }, lateAfter: "14:05" });
    expect(summarizeDay(out.rows, out)).toMatchObject({ total: 2, expected: 2, checkedIn: 1, late: 1, notIn: 0, notDue: 1 });
  });

  it("lists only the unit's approved and waiting leave around the day", async () => {
    const out = await unitDashboard(db([
      leave("today", "b", "2027-01-04", "2027-01-04"),
      leave("later", "a", "2027-01-10", "2027-01-11", { status: "PENDING_PRINCIPAL" }),
      leave("far", "a", "2027-03-01", "2027-03-01"),
      leave("cancelled", "a", "2027-01-05", "2027-01-05", { status: "CANCELLED" }),
      leave("other-unit", "z", "2027-01-04", "2027-01-04"),
    ]), head, "2027-01-04", noon);
    expect(out.leaves.map((l) => [l.id, l.part, l.waitingFor])).toEqual([["today", "FULL", null], ["later", null, "Principal"]]);
    expect(out.rows[1].leavePart).toBe("FULL");
  });

  it("refuses a day after today", async () => {
    await expect(unitDashboard(db([]), head, "2027-01-05", noon)).rejects.toThrow("Select a date up to today.");
  });
});

describe("dayState", () => {
  const row: DayStateInput = { status: "", lateAfter: "08:10", leavePart: null, holiday: null };
  const today = { isToday: true, now: "12:00" };
  it("reads each kind of day", () => {
    expect(dayState(row, today)).toBe("NOT_IN");
    expect(dayState({ ...row, checkIn: "08:00" }, today)).toBe("IN");
    expect(dayState({ ...row, checkIn: "08:00" }, { ...today, isToday: false })).toBe("NOT_OUT");
    expect(dayState({ ...row, checkIn: "08:00", checkOut: "16:30" }, today)).toBe("OUT");
    expect(dayState({ ...row, leavePart: "FULL" }, today)).toBe("LEAVE");
    expect(dayState({ ...row, holiday: "Sunday" }, today)).toBe("HOLIDAY");
    expect(dayState(row, { ...today, now: "08:00" })).toBe("NOT_DUE");
  });
});
