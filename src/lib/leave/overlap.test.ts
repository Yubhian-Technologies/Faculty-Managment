import { describe, expect, it } from "vitest";
import { findLeaveClash, spansClash, clashMessage } from "./overlap";

const day = (from: string, to = from, extra: object = {}) => ({ fromDate: from, toDate: to, ...extra });
const TODAY = "2026-12-18";

describe("spansClash", () => {
  it("shares a day -> clash; different days -> none", () => {
    expect(spansClash(day("2026-12-20"), day("2026-12-20", "2026-12-21"))).toBe(true);
    expect(spansClash(day("2026-12-20"), day("2026-12-21"))).toBe(false);
    expect(spansClash(day("2026-12-20", "2026-12-25"), day("2026-12-25", "2026-12-26"))).toBe(true);
  });
  it("forenoon + afternoon of one day do not clash; same half or a whole day does", () => {
    const fn = day("2026-12-20", "2026-12-20", { isHalfDay: true, halfDaySession: "FN" });
    const an = day("2026-12-20", "2026-12-20", { isHalfDay: true, halfDaySession: "AN" });
    expect(spansClash(fn, an)).toBe(false);
    expect(spansClash(fn, fn)).toBe(true);
    expect(spansClash(fn, day("2026-12-20"))).toBe(true);
  });
  it("a range ending in the forenoon leaves the afternoon free for another leave", () => {
    const range = day("2026-12-20", "2026-12-22", { lastDayHalf: "FN" });
    expect(spansClash(range, day("2026-12-22", "2026-12-22", { isHalfDay: true, halfDaySession: "AN" }))).toBe(false);
    expect(spansClash(range, day("2026-12-22"))).toBe(true);
  });
});

describe("findLeaveClash", () => {
  const tomorrow = day("2026-12-19");
  it("tomorrow is live, so tomorrow + day after together is refused, but the day after alone is fine", () => {
    for (const status of ["APPROVED", "PENDING_HOD"]) {
      const existing = [{ status, ...tomorrow }];
      expect(findLeaveClash(existing, day("2026-12-19", "2026-12-20"), TODAY)).not.toBeNull();
      expect(findLeaveClash(existing, day("2026-12-20"), TODAY)).toBeNull();
    }
  });
  it("rejected, cancelled, revoked and expired requests never block", () => {
    for (const status of ["REJECTED", "CANCELLED", "REVOKED", "EXPIRED"]) expect(findLeaveClash([{ status, ...tomorrow }], tomorrow, TODAY)).toBeNull();
  });
  it("an undecided request already past its start date counts as expired", () => {
    expect(findLeaveClash([{ status: "PENDING_HOD", ...day("2026-12-10", "2026-12-20") }], day("2026-12-19"), TODAY)).toBeNull();
  });
  it("the automatic late check-in deduction never blocks", () => {
    expect(findLeaveClash([{ status: "APPROVED", isLateAttendancePenalty: true, ...tomorrow }], tomorrow, TODAY)).toBeNull();
  });
  it("says whether the clash is approved or waiting", () => {
    expect(clashMessage({ status: "APPROVED", ...tomorrow })).toContain("approved leave (19/12/2026)");
    expect(clashMessage({ status: "PENDING_HOD", ...day("2026-12-19", "2026-12-21") })).toContain("19/12/2026 to 21/12/2026");
  });
});
