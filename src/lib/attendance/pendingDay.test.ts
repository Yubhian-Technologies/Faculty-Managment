import { describe, expect, it } from "vitest";
import { effectiveStatus, isPendingStatus, LEGACY_MISSED_CHECKOUT_REMARK } from "./pendingDay";

describe("effectiveStatus", () => {
  it("reads an undecided old missed check-out as Not Checked Out", () => {
    expect(effectiveStatus({ status: "ABSENT", remarks: LEGACY_MISSED_CHECKOUT_REMARK })).toBe("NOT_CHECKED_OUT");
  });
  it("reads the older wording of the automatic close (before 28/11/2026) the same way", () => {
    expect(effectiveStatus({ status: "ABSENT", remarks: "Attendance portal closed — checked in but not checked out, so marked absent" })).toBe("NOT_CHECKED_OUT");
  });
  it("reads a reason still waiting from the older Forgot Check-Out step as Not Checked Out", () => {
    expect(effectiveStatus({ status: "ABSENT", remarks: "Checked in but not checked out - reason sent, waiting for a decision", forgotCheckOut: { status: "PENDING" } })).toBe("NOT_CHECKED_OUT");
    expect(effectiveStatus({ status: "ABSENT", remarks: "x", forgotCheckOut: { status: "REJECTED" } })).toBe("ABSENT");
  });
  it("keeps a decided or hand-marked Absent", () => {
    expect(effectiveStatus({ status: "ABSENT", remarks: LEGACY_MISSED_CHECKOUT_REMARK, regularization: { outcome: "LOP" } })).toBe("ABSENT");
    expect(effectiveStatus({ status: "ABSENT", remarks: "Marked by HOD" })).toBe("ABSENT");
    expect(effectiveStatus({ status: "PRESENT" })).toBe("PRESENT");
  });
  it("knows the pending statuses", () => {
    expect(isPendingStatus("NOT_CHECKED_IN")).toBe(true);
    expect(isPendingStatus("NOT_CHECKED_OUT")).toBe(true);
    expect(isPendingStatus("ABSENT")).toBe(false);
  });
});
