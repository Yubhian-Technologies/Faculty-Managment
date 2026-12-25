import { describe, expect, it } from "vitest";
import { effectiveStatus, isPendingStatus, LEGACY_MISSED_CHECKOUT_REMARK } from "./pendingDay";

describe("effectiveStatus", () => {
  it("reads an undecided old missed check-out as Not Checked Out", () => {
    expect(effectiveStatus({ status: "ABSENT", remarks: LEGACY_MISSED_CHECKOUT_REMARK })).toBe("NOT_CHECKED_OUT");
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
