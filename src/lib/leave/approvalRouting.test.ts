import { describe, expect, it } from "vitest";
import {
  canDecideStage, resolveApproverStageForHeldRoles, resolveApproverStages, resolveApproverStagesForHeldRoles,
  sanitizeLeaveApprovalRouting, waitingStages,
} from "./approvalRouting";

describe("resolveApproverStageForHeldRoles", () => {
  it("routes a faculty member who is also an HOD as an HOD (Principal tier)", () => {
    expect(resolveApproverStageForHeldRoles(undefined, ["HOD", "PANEL_MEMBER"], "HOD", true)).toBe("PRINCIPAL");
  });

  it("routes plain faculty to their HOD", () => {
    expect(resolveApproverStageForHeldRoles(undefined, ["PANEL_MEMBER"], "PANEL_MEMBER", true)).toBe("HOD");
  });

  it("ignores the R&D Coordinator seat - the holder's leave still goes to their HOD", () => {
    expect(resolveApproverStageForHeldRoles(undefined, ["RND_COORDINATOR", "PANEL_MEMBER"], "PANEL_MEMBER", true)).toBe("HOD");
  });

  it("uses the most senior seat: a Principal's leave goes to Management", () => {
    expect(resolveApproverStageForHeldRoles(undefined, ["PRINCIPAL", "HOD", "PANEL_MEMBER"], "PRINCIPAL", true)).toBe("MANAGEMENT");
  });

  it("breaks a same-level tie by the higher approver tier, whatever the order", () => {
    const routing = { HOD: "MANAGEMENT" as const };
    expect(resolveApproverStageForHeldRoles(routing, ["HOD", "ACADEMICS"], "HOD", true)).toBe("MANAGEMENT");
    expect(resolveApproverStageForHeldRoles(routing, ["ACADEMICS", "HOD"], "ACADEMICS", true)).toBe("MANAGEMENT");
  });
});

describe("several approvers", () => {
  const routing = { HOD: ["PRINCIPAL", "VICE_PRINCIPAL"] as const, PANEL_MEMBER: ["VICE_PRINCIPAL", "HOD"] as const };
  const map = { HOD: [...routing.HOD], PANEL_MEMBER: [...routing.PANEL_MEMBER] };

  it("resolves all of them, the lowest first (the request's status)", () => {
    expect(resolveApproverStagesForHeldRoles(map, ["HOD", "PANEL_MEMBER"], "HOD", true)).toEqual(["VICE_PRINCIPAL", "PRINCIPAL"]);
    expect(resolveApproverStages(map, "PANEL_MEMBER", true)).toEqual(["HOD", "VICE_PRINCIPAL"]);
  });

  it("puts the Principal in the HOD's place when there is no department", () => {
    expect(resolveApproverStages(map, "PANEL_MEMBER", false)).toEqual(["VICE_PRINCIPAL", "PRINCIPAL"]);
  });

  it("lets any one of them decide, and only them", () => {
    const stages = waitingStages({ status: "PENDING_HOD", approverStages: ["HOD", "VICE_PRINCIPAL"] });
    expect(["HOD", "VICE_PRINCIPAL", "PRINCIPAL"].map((r) => canDecideStage(r, stages))).toEqual([true, true, true]);
    expect(canDecideStage("MANAGEMENT", stages)).toBe(false);
    expect(canDecideStage("VICE_PRINCIPAL", waitingStages({ status: "PENDING_PRINCIPAL" }))).toBe(false);
  });

  it("counts only the status once an HOD has forwarded it, and nothing once decided", () => {
    expect(waitingStages({ status: "PENDING_VICE_PRINCIPAL", approverStages: ["HOD", "VICE_PRINCIPAL"], hodAction: {} })).toEqual(["VICE_PRINCIPAL"]);
    expect(waitingStages({ status: "APPROVED", approverStages: ["HOD", "VICE_PRINCIPAL"] })).toEqual([]);
  });

  it("stores one approver as a value and several as an ordered list, refusing a role's own stage", () => {
    expect(sanitizeLeaveApprovalRouting({ HOD: ["PRINCIPAL", "VICE_PRINCIPAL", "PRINCIPAL"], PANEL_MEMBER: ["HOD"] }))
      .toEqual({ ok: true, routing: { HOD: ["VICE_PRINCIPAL", "PRINCIPAL"], PANEL_MEMBER: "HOD" } });
    expect(sanitizeLeaveApprovalRouting({ VICE_PRINCIPAL: ["PRINCIPAL", "VICE_PRINCIPAL"] }).ok).toBe(false);
    expect(sanitizeLeaveApprovalRouting({ HOD: [] }).ok).toBe(false);
  });
});
