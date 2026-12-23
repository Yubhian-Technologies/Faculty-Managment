import { describe, expect, it } from "vitest";
import { awaitingApprovalText } from "./approvalWaiting";

describe("awaitingApprovalText", () => {
  it("names the approver and the last day to decide", () => {
    expect(awaitingApprovalText("PENDING_HOD", "2026-12-18")).toBe("Waiting for HOD approval - your leave is not approved yet. It expires if not decided by 18/12/2026.");
    expect(awaitingApprovalText("PENDING_PRINCIPAL", undefined)).toBe("Waiting for Principal approval - your leave is not approved yet.");
  });
  it("says nothing when no approver is being waited for", () => {
    for (const s of ["PENDING_ACCEPTANCE", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED"] as const) expect(awaitingApprovalText(s, "2026-12-18")).toBeNull();
  });
});
