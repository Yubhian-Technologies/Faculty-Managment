import { describe, expect, it } from "vitest";
import { checkApproverRevokePermission, isLeavePeriodUnfinished, type RevocableLeaveFields } from "./revocation";

const TODAY = "2026-12-21";

function approvedLeave(overrides: Partial<RevocableLeaveFields> = {}): RevocableLeaveFields {
  return {
    uid: "fac-1",
    status: "APPROVED",
    department: "CSE",
    toDate: new Date("2026-12-22T00:00:00+05:30") as unknown as RevocableLeaveFields["toDate"],
    hodAction: { action: "APPROVED", by: "hod-1", byName: "HOD CSE", at: null as never },
    ...overrides,
  };
}

describe("isLeavePeriodUnfinished", () => {
  it("returns true for today or future dates and false for past dates", () => {
    expect(isLeavePeriodUnfinished("2026-12-21", TODAY)).toBe(true);
    expect(isLeavePeriodUnfinished("2026-12-25", TODAY)).toBe(true);
    expect(isLeavePeriodUnfinished("2026-12-20", TODAY)).toBe(false);
  });
});

describe("checkApproverRevokePermission", () => {
  it("allows HOD to revoke an active approved departmental leave they handled", () => {
    expect(
      checkApproverRevokePermission(approvedLeave(), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY)
    ).toEqual({ ok: true });
  });

  it("blocks HOD from revoking another department's leave, own leave, or Principal-approved leave", () => {
    const otherDept = checkApproverRevokePermission(approvedLeave({ department: "ECE" }), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY);
    expect(otherDept.ok).toBe(false);

    const own = checkApproverRevokePermission(approvedLeave({ uid: "hod-1" }), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY);
    expect(own.ok).toBe(false);

    const principalApproved = checkApproverRevokePermission(
      approvedLeave({ principalAction: { action: "APPROVED", by: "prin-1", byName: "Principal", at: null as never } }),
      { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] },
      TODAY
    );
    expect(principalApproved.ok).toBe(false);
  });

  it("allows Principal and Vice Principal to revoke college leaves except own or management-approved", () => {
    const req = approvedLeave({ hodAction: undefined, principalAction: { action: "APPROVED", by: "prin-1", byName: "Principal", at: null as never } });
    expect(checkApproverRevokePermission(req, { uid: "prin-1", role: "PRINCIPAL" }, TODAY)).toEqual({ ok: true });
    expect(checkApproverRevokePermission(req, { uid: "vp-1", role: "VICE_PRINCIPAL" }, TODAY)).toEqual({ ok: true });

    const mgmt = approvedLeave({ hodAction: undefined, managementAction: { action: "APPROVED", by: "mgmt-1", byName: "Management", at: null as never } });
    expect(checkApproverRevokePermission(mgmt, { uid: "prin-1", role: "PRINCIPAL" }, TODAY).ok).toBe(false);
  });

  it("blocks revoking non-approved, completed, penalty, or unauthorized-role requests", () => {
    expect(checkApproverRevokePermission(approvedLeave({ status: "PENDING_HOD" }), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY).ok).toBe(false);
    expect(checkApproverRevokePermission(approvedLeave({ toDate: "2026-12-20" as never }), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY).ok).toBe(false);
    expect(checkApproverRevokePermission(approvedLeave({ isLateAttendancePenalty: true }), { uid: "hod-1", role: "HOD", hodDepts: ["CSE"] }, TODAY).ok).toBe(false);
    expect(checkApproverRevokePermission(approvedLeave(), { uid: "fac-2", role: "PANEL_MEMBER" }, TODAY).ok).toBe(false);
  });
});
