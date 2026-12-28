import { describe, expect, it } from "vitest";
import { casualLeaveJoinError, dayLimitError, type JoinableLeave } from "./applicationRules";

// 2026-12-26 is a Saturday, 2026-12-27 a Sunday.
const sunday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() === 0;
const leave = (leaveTypeCode: JoinableLeave["leaveTypeCode"], fromDate: string, toDate: string, totalDays: number, extra: Partial<JoinableLeave> = {}): JoinableLeave =>
  ({ leaveTypeCode, fromDate, toDate, totalDays, status: "APPROVED", ...extra });
const check = (candidate: JoinableLeave, others: JoinableLeave[]) => casualLeaveJoinError(candidate, others, sunday, "2026-12-20");

describe("day limits", () => {
  it("caps Casual Leave at 3 days and starts Earned Leave at 3", () => {
    expect(dayLimitError("CL", 3)).toBeNull();
    expect(dayLimitError("CL", 4)).toMatch(/at most 3/);
    expect(dayLimitError("EL", 2)).toMatch(/at least 3/);
    expect(dayLimitError("EL", 3)).toBeNull();
    expect(dayLimitError("SL", 10)).toBeNull();
  });
});

describe("Casual Leave is not combined", () => {
  it("refuses another leave next to it, across a Sunday too", () => {
    expect(check(leave("SL", "2026-12-28", "2026-12-28", 1), [leave("CL", "2026-12-26", "2026-12-26", 1)])).toMatch(/cannot be combined/);
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [leave(undefined, "2026-12-29", "2026-12-30", 2)])).toMatch(/cannot be combined/);
  });
  it("allows it with a working day between, and beside On Duty or a late check-in deduction", () => {
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [leave("SL", "2026-12-30", "2026-12-30", 1)])).toBeNull();
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [leave("OD", "2026-12-29", "2026-12-29", 1)])).toBeNull();
    expect(check(leave("SL", "2026-12-29", "2026-12-29", 1), [leave("CL", "2026-12-28", "2026-12-28", 0.5, { isLateAttendancePenalty: true })])).toBeNull();
  });
  it("joins a forenoon and an afternoon of one day, but not across a worked afternoon", () => {
    const fn = leave("SL", "2026-12-28", "2026-12-28", 0.5, { isHalfDay: true, halfDaySession: "FN" });
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 0.5, { isHalfDay: true, halfDaySession: "AN" }), [fn])).toMatch(/cannot be combined/);
    expect(check(leave("CL", "2026-12-29", "2026-12-29", 1), [fn])).toBeNull();
  });
  it("counts back-to-back Casual Leave together", () => {
    const first = leave("CL", "2026-12-24", "2026-12-26", 3);
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [first])).toMatch(/4 days in a row/);
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [leave("CL", "2026-12-26", "2026-12-26", 1)])).toBeNull();
  });
  it("ignores rejected and cancelled requests", () => {
    expect(check(leave("CL", "2026-12-28", "2026-12-28", 1), [leave("SL", "2026-12-29", "2026-12-29", 1, { status: "REJECTED" })])).toBeNull();
  });
});
