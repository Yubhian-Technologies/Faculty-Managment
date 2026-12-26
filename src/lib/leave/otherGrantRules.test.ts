import { describe, expect, it } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import { grantInputError, grantState, grantUseError, isLongLeave, replacementStage } from "./otherGrantRules";
import { createLeaveRequestOnce } from "./submissionGuard";
import type { LeaveRequest } from "@/types/leave";

const grant = { uid: "u1", status: "OPEN" as const, fromDate: "2027-01-01", toDate: "2027-06-30", category: "MATERNITY" as const };
const day = (s: string) => s;

describe("HOD-enabled leave types", () => {
  it("counts long leave as more than 15 calendar days", () => {
    expect(isLongLeave("2027-01-01", "2027-01-15")).toBe(false);
    expect(isLongLeave("2027-01-01", "2027-01-16")).toBe(true);
  });

  it("checks what is being enabled", () => {
    const input = { category: "SABBATICAL", fromDate: "2027-01-01", toDate: "2027-03-01" };
    expect(grantInputError(input, "2026-12-26")).toBeNull();
    expect(grantInputError({ ...input, category: "HOLIDAY" }, "2026-12-26")).toBe("Select a leave type.");
    expect(grantInputError({ ...input, fromDate: "2027-02-30" }, "2026-12-26")).toBe("Select a From Date.");
    expect(grantInputError({ ...input, toDate: "2026-12-31" }, "2026-12-26")).toBe("To Date must be on or after From Date.");
    expect(grantInputError({ ...input, toDate: "2030-01-01" }, "2026-12-26")).toBe("The period cannot be longer than 2 years.");
  });

  it("lets only that person apply, once, inside the period", () => {
    const use = { uid: "u1", fromDate: "2027-01-05", toDate: "2027-04-05", used: false };
    expect(grantUseError(grant, use, day)).toBeNull();
    expect(grantUseError(grant, { ...use, uid: "u2" }, day)).toBe("This leave type is not enabled for you.");
    expect(grantUseError(grant, { ...use, used: true }, day)).toContain("already applied");
    expect(grantUseError(grant, { ...use, toDate: "2027-07-01" }, day)).toContain("Choose dates inside that period.");
    expect(grantUseError({ ...grant, status: "WITHDRAWN" }, use, day)).toContain("withdrawn");
    expect(grantState(grant, true, "2028-01-01")).toBe("USED");
    expect(grantState(grant, false, "2028-01-01")).toBe("ENDED");
  });

  it("moves a replacement through its stages", () => {
    const leave = { status: "PENDING_HOD", toDate: "2027-03-31" };
    expect(replacementStage("PLANNED", leave, "2027-01-01")).toBe("WAITING_APPROVAL");
    expect(replacementStage("PLANNED", { ...leave, status: "APPROVED" }, "2027-01-01")).toBe("TO_APPLY");
    expect(replacementStage("PLANNED", { ...leave, status: "REJECTED" }, "2027-01-01")).toBe("HIDDEN");
    expect(replacementStage("APPLIED", { ...leave, status: "APPROVED" }, "2027-02-01")).toBe("IN_PLACE");
    expect(replacementStage("APPLIED", { ...leave, status: "REVOKED" }, "2027-02-01")).toBe("TO_HAND_BACK");
    expect(replacementStage("APPLIED", { ...leave, status: "APPROVED" }, "2027-04-01")).toBe("TO_HAND_BACK");
  });

  it("creates one live request per enabled type", async () => {
    const db = new FakeFirestore({ latencyMs: 3 });
    const request = (from: string) => ({ uid: "u1", otherGrantId: "g1", status: "PENDING_HOD", fromDate: new Date(from), toDate: new Date(from) }) as unknown as Omit<LeaveRequest, "id">;
    const results = await Promise.allSettled([
      createLeaveRequestOnce(asFirestore(db), "c1", "u1", request("2099-01-05")),
      createLeaveRequestOnce(asFirestore(db), "c1", "u1", request("2099-02-05")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});
