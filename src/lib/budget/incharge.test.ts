import { describe, expect, it } from "vitest";
import { canAssignIncharge, canInchargeEdit, cleanDraftGroups, isBudgetBeingPrepared, isBudgetIncharge } from "./incharge";
import type { BudgetRequestStatus } from "@/types";

const req = (status: BudgetRequestStatus, extra: { budgetInchargeUid?: string | null; isEmergency?: boolean } = {}) => ({ status, ...extra });

describe("budget in-charge rules", () => {
  it("a budget is being prepared only before submission or after a return", () => {
    expect(isBudgetBeingPrepared(req("PENDING_SUBMISSION"))).toBe(true);
    expect(isBudgetBeingPrepared(req("RETURNED_TO_HOD"))).toBe(true);
    for (const s of ["PENDING_PRINCIPAL_VERIFICATION", "L1_FROZEN", "PRINCIPAL_REJECTED", "FINANCE_APPROVED", "FINANCE_REJECTED"] as const) {
      expect(isBudgetBeingPrepared(req(s))).toBe(false);
    }
  });

  it("an emergency request is never prepared by an in-charge", () => {
    expect(isBudgetBeingPrepared(req("PENDING_SUBMISSION", { isEmergency: true }))).toBe(false);
    expect(canAssignIncharge(req("RETURNED_TO_HOD", { isEmergency: true }))).toBe(false);
  });

  it("only the named in-charge is the in-charge", () => {
    expect(isBudgetIncharge({ budgetInchargeUid: "u1" }, "u1")).toBe(true);
    expect(isBudgetIncharge({ budgetInchargeUid: "u1" }, "u2")).toBe(false);
    expect(isBudgetIncharge({ budgetInchargeUid: null }, "u1")).toBe(false);
    expect(isBudgetIncharge({}, "")).toBe(false);
  });

  it("the in-charge edits while preparing, never after the HOD has submitted", () => {
    expect(canInchargeEdit(req("PENDING_SUBMISSION", { budgetInchargeUid: "u1" }), "u1")).toBe(true);
    expect(canInchargeEdit(req("RETURNED_TO_HOD", { budgetInchargeUid: "u1" }), "u1")).toBe(true);
    expect(canInchargeEdit(req("PENDING_PRINCIPAL_VERIFICATION", { budgetInchargeUid: "u1" }), "u1")).toBe(false);
    expect(canInchargeEdit(req("L1_FROZEN", { budgetInchargeUid: "u1" }), "u1")).toBe(false);
    expect(canInchargeEdit(req("PENDING_SUBMISSION", { budgetInchargeUid: "u1" }), "u2")).toBe(false);
  });

  it("the HOD can name an in-charge only while the budget is being prepared", () => {
    expect(canAssignIncharge(req("PENDING_SUBMISSION"))).toBe(true);
    expect(canAssignIncharge(req("RETURNED_TO_HOD"))).toBe(true);
    expect(canAssignIncharge(req("PENDING_PRINCIPAL_VERIFICATION"))).toBe(false);
  });

  it("a draft drops groups with no named item and allows an empty draft", () => {
    const groups = [
      { id: "a", category: "Furniture", items: [{ title: "Chairs" }, { title: "  " }] },
      { id: "b", category: "Other", items: [{ title: "" }] },
    ];
    const cleaned = cleanDraftGroups<(typeof groups)[number]>(groups);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].items).toEqual([{ title: "Chairs" }]);
    expect(cleanDraftGroups(undefined)).toEqual([]);
  });
});
