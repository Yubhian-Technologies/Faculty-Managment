import { describe, expect, it } from "vitest";
import { isLateCheckIn } from "./lateStatus";
import {
  cleanPermissionInput, correctionWindowStart, coveredDates, coversDate, lateAfterWith, lateCountChange, overlaps, permissionPhase, weekdaysLabel,
  type PermissionStatus,
} from "./attendancePermission";
import { permittedToLeave } from "./earlyCheckOut";

const ctx = { today: "2026-12-05", lateAfter: "08:10", endTime: "16:30" };
const good = { from: "2026-12-01", to: "2027-03-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "08:30", checkOutFrom: "", reason: "Small child" };
const P = (o: Partial<{ from: string; to: string; weekdays: number[]; status: PermissionStatus }> = {}) =>
  ({ status: "ACTIVE" as PermissionStatus, from: "2026-12-01", to: "2026-12-31", weekdays: [1, 2, 3, 4, 5, 6], ...o });

describe("cleanPermissionInput", () => {
  it("accepts a normal grant, back to the 1st of the month", () => {
    const r = cleanPermissionInput(good, ctx);
    expect(r.ok && r.value).toMatchObject({ from: "2026-12-01", checkInBy: "08:30", checkOutFrom: null });
  });
  it("refuses more than 6 months, a From before the correction window, no days, no time, no reason", () => {
    expect(cleanPermissionInput({ ...good, to: "2027-06-30" }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, from: "2026-11-24" }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, weekdays: [0] }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, checkInBy: "" }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, reason: " " }, ctx).ok).toBe(false);
  });
  it("an edit may keep its own older From date", () => {
    expect(cleanPermissionInput({ ...good, from: "2026-11-10" }, { ...ctx, keepFrom: "2026-11-10" }).ok).toBe(true);
  });
  it("requester mode refuses any backdate before today", () => {
    expect(cleanPermissionInput({ ...good, from: "2026-12-04" }, { ...ctx, noBackdate: true }).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, from: "2026-12-05" }, { ...ctx, noBackdate: true }).ok).toBe(true);
  });
  it("Check In By must be after the college cut-off; Check Out From before the End Time, and needs one", () => {
    expect(cleanPermissionInput({ ...good, checkInBy: "08:05" }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, checkOutFrom: "16:45" }, ctx).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, checkOutFrom: "15:30" }, { ...ctx, endTime: null }).ok).toBe(false);
    expect(cleanPermissionInput({ ...good, checkInBy: "", checkOutFrom: "15:30" }, ctx).ok).toBe(true);
    expect(cleanPermissionInput({ ...good, checkInBy: "15:40", checkOutFrom: "15:30" }, ctx).ok).toBe(false);
  });
});

describe("correction window", () => {
  it("reaches back to the start of the oldest open correction cycle", () => {
    expect(correctionWindowStart("2026-12-05")).toBe("2026-11-26");
    expect(correctionWindowStart("2026-12-25")).toBe("2026-11-26");
    expect(correctionWindowStart("2026-12-26")).toBe("2026-12-26");
  });
});

describe("days covered", () => {
  it("only its weekdays, only while active", () => {
    expect(coversDate(P({ weekdays: [1, 3, 5] }), "2026-12-07")).toBe(true); // Mon
    expect(coversDate(P({ weekdays: [1, 3, 5] }), "2026-12-08")).toBe(false); // Tue
    expect(coversDate(P({ status: "REVOKED" }), "2026-12-07")).toBe(false);
    expect(coveredDates(P({ weekdays: [1] }), "2026-12-01", "2026-12-15")).toEqual(["2026-12-07", "2026-12-14"]);
  });
  it("overlap needs a shared date AND a shared weekday", () => {
    expect(overlaps(P({ weekdays: [1, 3, 5] }), P({ weekdays: [2, 4, 6] }))).toBe(false);
    expect(overlaps(P({ to: "2026-12-10" }), P({ from: "2026-12-11" }))).toBe(false);
    expect(overlaps(P(), P({ from: "2026-12-20", to: "2027-01-10", weekdays: [6] }))).toBe(true);
    // Shared weekday, but the overlapping days don't include it.
    expect(overlaps(P({ from: "2026-12-01", to: "2026-12-02", weekdays: [2, 5] }), P({ from: "2026-12-02", to: "2026-12-03", weekdays: [5] }))).toBe(false);
  });
  it("phase and labels", () => {
    expect(permissionPhase(P(), "2026-12-05")).toBe("ACTIVE");
    expect(permissionPhase(P({ from: "2026-12-10" }), "2026-12-05")).toBe("UPCOMING");
    expect(permissionPhase(P({ to: "2026-12-04" }), "2026-12-05")).toBe("ENDED");
    expect(permissionPhase(P({ status: "PENDING" }), "2026-12-05")).toBe("PENDING");
    expect(permissionPhase(P({ status: "REJECTED" }), "2026-12-05")).toBe("REJECTED");
    expect(permissionPhase(P({ status: "CANCELLED" }), "2026-12-05")).toBe("CANCELLED");
    expect(weekdaysLabel([1, 2, 3, 4, 5, 6])).toBe("Mon-Sat");
    expect(weekdaysLabel([5, 1, 3])).toBe("Mon, Wed, Fri");
  });
});

describe("late cut-off with a permission", () => {
  it("Check In By is the cut-off - after it is still late", () => {
    const cut = lateAfterWith("08:10", "08:30");
    expect(isLateCheckIn("08:28", null, cut)).toBe(false);
    expect(isLateCheckIn("08:30", null, cut)).toBe(false);
    expect(isLateCheckIn("08:31", null, cut)).toBe(true);
    expect(isLateCheckIn("08:46", null, cut)).toBe(true);
  });
  it("a later day cut-off (forenoon leave) wins", () => {
    expect(lateAfterWith("13:05", "08:30")).toBe("13:05");
    expect(lateAfterWith("08:10", null)).toBe("08:10");
  });
  it("re-judging a recorded day", () => {
    expect(lateCountChange({ checkIn: "08:28", lateAfter: "08:10", source: "BIOMETRIC" }, "08:30", isLateCheckIn)).toBe("REMOVE");
    expect(lateCountChange({ checkIn: "08:46", lateAfter: "08:10", source: "BIOMETRIC" }, "08:30", isLateCheckIn)).toBeNull();
    expect(lateCountChange({ checkIn: "08:28", lateAfter: "08:30", source: "BIOMETRIC" }, "08:10", isLateCheckIn)).toBe("ADD");
    expect(lateCountChange({ checkIn: "08:28", lateAfter: "08:10", source: "IMPORTED" }, "08:30", isLateCheckIn)).toBeNull();
    expect(lateCountChange({ checkIn: "08:28", lateAfter: "08:10", lateExcused: true }, "08:30", isLateCheckIn)).toBeNull();
    // An old one-day permission already excused the day: nothing to change.
    expect(lateCountChange({ checkIn: "08:28", lateAfter: "08:10", permittedCheckInTime: "08:30" }, "08:30", isLateCheckIn)).toBeNull();
  });
  it("leaving under Check Out From", () => {
    expect(permittedToLeave("15:30", "15:30")).toBe(true);
    expect(permittedToLeave("15:29", "15:30")).toBe(false);
    expect(permittedToLeave("15:30", null)).toBe(false);
  });
});
