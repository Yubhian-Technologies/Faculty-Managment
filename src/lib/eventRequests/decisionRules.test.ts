import { describe, expect, it } from "vitest";
import { canDecideStage, hasApproved, isEditable, planBlockedReason, reportBlockedReason, eventInputSchema, isOwnUploadUrl } from "./rules";

const base = { actorUid: "u1", requesterUid: "f1" };

describe("canDecideStage", () => {
  it("lets only the department's HOD decide the HOD stage", () => {
    expect(canDecideStage({ ...base, stage: "HOD", actorRoles: ["HOD"], headsRequestDepartment: true })).toBe(true);
    expect(canDecideStage({ ...base, stage: "HOD", actorRoles: ["HOD"], headsRequestDepartment: false })).toBe(false);
    expect(canDecideStage({ ...base, stage: "HOD", actorRoles: ["PRINCIPAL"], headsRequestDepartment: false })).toBe(false);
  });
  it("keeps the stages in order: Principal and Office cannot jump ahead", () => {
    expect(canDecideStage({ ...base, stage: "HOD", actorRoles: ["PRINCIPAL", "ACCOUNTS"], headsRequestDepartment: false })).toBe(false);
    expect(canDecideStage({ ...base, stage: "PRINCIPAL", actorRoles: ["ACCOUNTS"], headsRequestDepartment: false })).toBe(false);
    expect(canDecideStage({ ...base, stage: "PRINCIPAL", actorRoles: ["PRINCIPAL"], headsRequestDepartment: false })).toBe(true);
    expect(canDecideStage({ ...base, stage: "PRINCIPAL", actorRoles: ["VICE_PRINCIPAL"], headsRequestDepartment: false })).toBe(true);
    expect(canDecideStage({ ...base, stage: "ACCOUNTS", actorRoles: ["ACCOUNTS"], headsRequestDepartment: false })).toBe(true);
  });
  it("treats an older request's College Office stage as Accounts", () => {
    expect(canDecideStage({ ...base, stage: "COLLEGE_OFFICE", actorRoles: ["ACCOUNTS"], headsRequestDepartment: false })).toBe(true);
    expect(canDecideStage({ ...base, stage: "COLLEGE_OFFICE", actorRoles: ["COLLEGE_OFFICE"], headsRequestDepartment: false })).toBe(false);
  });
  it("lets only Accounts decide the last stage", () => {
    for (const roles of [["HOD"], ["PRINCIPAL"], ["VICE_PRINCIPAL"], ["COLLEGE_OFFICE"], ["PANEL_MEMBER"]]) {
      expect(canDecideStage({ ...base, stage: "ACCOUNTS", actorRoles: roles, headsRequestDepartment: true })).toBe(false);
    }
  });
  it("never lets one login approve two stages of the same request", () => {
    expect(canDecideStage({ ...base, stage: "PRINCIPAL", actorRoles: ["HOD", "PRINCIPAL"], headsRequestDepartment: true, alreadyApproved: true })).toBe(false);
    expect(canDecideStage({ ...base, stage: "PRINCIPAL", actorRoles: ["HOD", "PRINCIPAL"], headsRequestDepartment: true, alreadyApproved: false })).toBe(true);
  });
  it("never lets someone decide their own request", () => {
    expect(canDecideStage({ actorUid: "f1", requesterUid: "f1", stage: "HOD", actorRoles: ["HOD"], headsRequestDepartment: true })).toBe(false);
  });
});

describe("eventInputSchema", () => {
  const common = { title: "Hackathon", startDate: "2026-12-10", endDate: "2026-12-12", venue: "Seminar Hall", description: "d", expectedOutcomes: "o" };
  const external = { ...common, eventType: "EXTERNAL", purpose: "p" };
  const internal = { ...common, eventType: "INTERNAL", targetAudience: "II year", accommodation: false, budget: 25000 };
  it("accepts a complete external request, with or without a fee", () => {
    expect(eventInputSchema.safeParse(external).success).toBe(true);
    expect(eventInputSchema.safeParse({ ...external, registrationFee: 500 }).success).toBe(true);
  });
  it("accepts a complete internal request, accommodation yes or no", () => {
    expect(eventInputSchema.safeParse(internal).success).toBe(true);
    expect(eventInputSchema.safeParse({ ...internal, accommodation: true }).success).toBe(true);
  });
  it("needs the fields of its own kind", () => {
    expect(eventInputSchema.safeParse({ ...external, purpose: "" }).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...internal, targetAudience: "" }).success).toBe(false);
    const { accommodation: _a, ...noAccommodation } = internal;
    void _a;
    expect(eventInputSchema.safeParse(noAccommodation).success).toBe(false);
    const { budget: _b, ...noBudget } = internal;
    void _b;
    expect(eventInputSchema.safeParse(noBudget).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...internal, budget: -1 }).success).toBe(false);
  });
  it("needs a type", () => expect(eventInputSchema.safeParse(common).success).toBe(false));
  it("rejects an end date before the start date", () => expect(eventInputSchema.safeParse({ ...external, endDate: "2026-12-09" }).success).toBe(false));
  it("rejects a missing venue", () => expect(eventInputSchema.safeParse({ ...external, venue: "" }).success).toBe(false));
});

describe("plan and report gating", () => {
  const req = (status: "PENDING" | "APPROVED" | "REJECTED") => ({ status, payload: { endDate: "2026-12-12" } } as Parameters<typeof planBlockedReason>[0]);
  it("allows the plan only on an approved request before the event ends", () => {
    expect(planBlockedReason(req("PENDING"), "2026-12-05")).toBeTruthy();
    expect(planBlockedReason(req("REJECTED"), "2026-12-05")).toBeTruthy();
    expect(planBlockedReason(req("APPROVED"), "2026-12-05")).toBeNull();
    expect(planBlockedReason(req("APPROVED"), "2026-12-13")).toBeTruthy();
  });
  it("allows the report only on an approved request after the event ends", () => {
    expect(reportBlockedReason(req("APPROVED"), "2026-12-12")).toBeTruthy();
    expect(reportBlockedReason(req("APPROVED"), "2026-12-13")).toBeNull();
    expect(reportBlockedReason(req("PENDING"), "2026-12-13")).toBeTruthy();
  });
});

describe("isOwnUploadUrl", () => {
  const url = (path: string) => `https://firebasestorage.googleapis.com/v0/b/bkt/o/${encodeURIComponent(path)}?alt=media&token=t`;
  it("accepts only this college's own uploads", () => {
    expect(isOwnUploadUrl(url("external-events/c1/u1/a.png"), "c1")).toBe(true);
    expect(isOwnUploadUrl(url("external-events/c2/u1/a.png"), "c1")).toBe(false);
    expect(isOwnUploadUrl("https://evil.example.com/x.png", "c1")).toBe(false);
  });
});

describe("isEditable", () => {
  const r = (status: string, stageIndex: number, actions: string[]) => ({ status, stageIndex, history: actions.map((action) => ({ action })) } as unknown as Parameters<typeof isEditable>[0]);
  it("is editable only while waiting at the HOD with nobody having acted", () => {
    expect(isEditable(r("PENDING", 0, ["SUBMIT"]))).toBe(true);
    expect(isEditable(r("PENDING", 1, ["SUBMIT", "APPROVE"]))).toBe(false);
    expect(isEditable(r("REJECTED", 0, ["SUBMIT", "REJECT"]))).toBe(false);
    expect(isEditable(r("CANCELLED", 0, ["SUBMIT", "CANCEL"]))).toBe(false);
  });
});

describe("hasApproved", () => {
  const h = (action: string, actorUid: string) => ({ action, actorUid });
  const req = { history: [h("SUBMIT", "f1"), h("APPROVE", "hod1")] } as unknown as Parameters<typeof hasApproved>[0];
  it("is true only for a login that approved an earlier stage", () => {
    expect(hasApproved(req, "hod1")).toBe(true);
    expect(hasApproved(req, "p1")).toBe(false);
    expect(hasApproved(req, "f1")).toBe(false);
  });
});
