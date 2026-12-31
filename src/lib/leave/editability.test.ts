import { describe, expect, it } from "vitest";
import { isLeaveRequestEditable, leaveDatesChanged } from "./editability";

describe("leaveDatesChanged", () => {
  const range = { fromDate: new Date("2026-12-30") as never, toDate: new Date("2027-01-01") as never, isHalfDay: false, firstDayHalf: "AN" as const };
  const same = { fromDate: "2026-12-30", toDate: "2027-01-01", isHalfDay: false, firstDayHalf: "AN" };

  it("allows an edit that keeps the dates and halves", () => {
    expect(leaveDatesChanged(range, same)).toBe(false);
    // A session left over from an earlier half day does not count on a full day.
    expect(leaveDatesChanged({ ...range, halfDaySession: "FN" }, same)).toBe(false);
  });

  it("refuses another date or half", () => {
    expect(leaveDatesChanged(range, { ...same, fromDate: "2026-12-31" })).toBe(true);
    expect(leaveDatesChanged(range, { ...same, toDate: "2026-12-31" })).toBe(true);
    expect(leaveDatesChanged(range, { ...same, firstDayHalf: null })).toBe(true);
    expect(leaveDatesChanged(range, { ...same, lastDayHalf: "FN" })).toBe(true);
    const half = { fromDate: new Date("2026-12-30") as never, toDate: new Date("2026-12-30") as never, isHalfDay: true, halfDaySession: "FN" as const };
    const halfSame = { fromDate: "2026-12-30", toDate: "2026-12-30", isHalfDay: true, halfDaySession: "FN" };
    expect(leaveDatesChanged(half, halfSame)).toBe(false);
    expect(leaveDatesChanged(half, { ...halfSame, halfDaySession: "AN" })).toBe(true);
    expect(leaveDatesChanged(half, { ...halfSame, isHalfDay: false })).toBe(true);
  });
});

describe("isLeaveRequestEditable", () => {
  it("is editable while awaiting acceptance, before anyone has decided", () => {
    expect(isLeaveRequestEditable({ status: "PENDING_ACCEPTANCE" })).toBe(true);
  });

  it("is editable at its first pending stage, before that stage's approver acts", () => {
    expect(isLeaveRequestEditable({ status: "PENDING_HOD" })).toBe(true);
    expect(isLeaveRequestEditable({ status: "PENDING_PRINCIPAL" })).toBe(true);
  });

  it("locks once the HOD has acted, even if a later stage is still pending", () => {
    expect(
      isLeaveRequestEditable({
        status: "PENDING_VICE_PRINCIPAL",
        hodAction: { action: "APPROVED", by: "u1", byName: "HOD", at: null as never },
      })
    ).toBe(false);
  });

  it("locks once the Principal has acted", () => {
    expect(
      isLeaveRequestEditable({
        status: "APPROVED",
        principalAction: { action: "APPROVED", by: "u1", byName: "Principal", at: null as never },
      })
    ).toBe(false);
  });

  it("locks on every terminal status regardless of action records", () => {
    expect(isLeaveRequestEditable({ status: "APPROVED" })).toBe(false);
    expect(isLeaveRequestEditable({ status: "REJECTED" })).toBe(false);
    expect(isLeaveRequestEditable({ status: "CANCELLED" })).toBe(false);
    expect(isLeaveRequestEditable({ status: "REVOKED" })).toBe(false);
    expect(isLeaveRequestEditable({ status: "EXPIRED" })).toBe(false);
  });
});
