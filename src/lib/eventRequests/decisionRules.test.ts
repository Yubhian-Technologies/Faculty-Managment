import { describe, expect, it } from "vitest";
import { canDecideStage, hasApproved, isEditable, minEventStartDate, reportBlockedReason, startDateBlockedReason, eventInputSchema, isOwnUploadUrl } from "./rules";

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
  // A request is the profile's Professional Development entry plus the dates, place and level approval needs.
  const base = { title: "AI FDP", startDate: "2026-12-10", endDate: "2026-12-12", venue: "Chennai", eventScope: "NATIONAL", training: { type: "FDP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "OFFLINE" } };
  const external = { ...base, eventType: "EXTERNAL" };
  const internal = { ...base, eventType: "INTERNAL", budgetItems: [{ particulars: "Hall", amount: 5000 }] };
  it("accepts a complete external and internal request", () => {
    expect(eventInputSchema.safeParse(external).success).toBe(true);
    expect(eventInputSchema.safeParse(internal).success).toBe(true);
  });
  it("an internal event needs its budget items; external ones have none", () => {
    expect(eventInputSchema.safeParse({ ...internal, budgetItems: [] }).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...internal, budgetItems: [{ particulars: "", amount: 5 }] }).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...internal, budgetItems: [{ particulars: "Hall", amount: -1 }] }).success).toBe(false);
    const { budgetItems: _b, ...none } = internal;
    void _b;
    expect(eventInputSchema.safeParse(none).success).toBe(false);
  });
  it("no longer asks for the old request-only fields", () => {
    // description, purpose, outcomes, fee, budget, accommodation, audience, industry experts are not part of it any more
    const parsed = eventInputSchema.safeParse({ ...internal, description: "d", purpose: "p", budget: 5, guests: [] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && Object.keys(parsed.data)).not.toContain("budget");
    expect(parsed.success && Object.keys(parsed.data)).not.toContain("guests");
  });
  it("needs the basics: title, dates, place and National / International, in order", () => {
    for (const key of ["title", "startDate", "endDate", "venue", "eventScope", "training"] as const) {
      const { [key]: _x, ...rest } = external;
      void _x;
      expect(eventInputSchema.safeParse(rest).success).toBe(false);
    }
    expect(eventInputSchema.safeParse({ ...external, eventScope: "LOCAL" }).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...external, startDate: "2026-12-12", endDate: "2026-12-10" }).success).toBe(false);
    expect(eventInputSchema.safeParse({ ...external, eventType: "OTHER" }).success).toBe(false);
  });
  it("asks for the profile's Professional Development fields", () => {
    const withTraining = (training: object) => eventInputSchema.safeParse({ ...internal, training });
    expect(withTraining({ type: "FDP", participatedOrConducted: "CONDUCTED" }).success).toBe(false); // mode is needed
    expect(withTraining({ type: "FDP", modeOfTheProgram: "OFFLINE" }).success).toBe(false); // Participated or Conducted is needed
    expect(withTraining({ type: "PLACEMENT_TRAINING", modeOfTheProgram: "OFFLINE" }).success).toBe(true); // always Conducted
    expect(withTraining({ type: "WORKSHOP", participatedOrConducted: "CONDUCTED", modeOfTheProgram: "HYBRID", beneficiaries: "STUDENTS", numberOfResourcePersons: 1, resourcePersonsDetails: ["Ravi, TCS"] }).success).toBe(true);
    expect(withTraining({ type: "OTHER", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "ONLINE" }).success).toBe(false); // says what "Other" is
    expect(withTraining({ type: "OTHER", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "ONLINE", pleaseSpecifyType: "Boot camp" }).success).toBe(true);
    expect(withTraining({ type: "CERTIFICATION", modeOfTheProgram: "ONLINE", numberOfWeeks: 6 }).success).toBe(false); // certification type
    expect(withTraining({ type: "CERTIFICATION", modeOfTheProgram: "ONLINE", certificationType: "INDUSTRY" }).success).toBe(false); // weeks
    expect(withTraining({ type: "MOOC", modeOfTheProgram: "ONLINE", numberOfWeeks: 12 }).success).toBe(true);
    expect(withTraining({ type: "NOPE", modeOfTheProgram: "ONLINE" }).success).toBe(false);
  });
  it("needs a type", () => expect(eventInputSchema.safeParse(base).success).toBe(false));
  it("rejects an end date before the start date", () => expect(eventInputSchema.safeParse({ ...external, endDate: "2026-12-09" }).success).toBe(false));
  it("rejects a missing venue", () => expect(eventInputSchema.safeParse({ ...external, venue: "" }).success).toBe(false));
});

describe("report gating", () => {
  const req = (status: "PENDING" | "APPROVED" | "REJECTED") => ({ status, payload: { endDate: "2026-12-12" } } as Parameters<typeof reportBlockedReason>[0]);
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

describe("startDateBlockedReason & minEventStartDate", () => {
  it("computes the next calendar day across month and year boundaries", () => {
    expect(minEventStartDate("2026-12-12")).toBe("2026-12-13");
    expect(minEventStartDate("2026-12-31")).toBe("2027-01-01");
  });
  it("blocks past dates and same-day events, allowing at least one day ahead", () => {
    expect(startDateBlockedReason("2026-12-11", "2026-12-12")).toBeTruthy();
    expect(startDateBlockedReason("2026-12-12", "2026-12-12")).toBeTruthy();
    expect(startDateBlockedReason("2026-12-13", "2026-12-12")).toBeNull();
  });
});

describe("budget and advance", () => {
  const event = { title: "AI FDP", startDate: "2026-12-10", endDate: "2026-12-12", venue: "Chennai", eventScope: "NATIONAL", training: { type: "FDP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "OFFLINE" } };
  const ext = { ...event, eventType: "EXTERNAL" };
  const int = { ...event, eventType: "INTERNAL", budgetItems: [{ particulars: "Hall", amount: 5000 }] };
  const ok = (v: unknown) => eventInputSchema.safeParse(v).success;
  it("no budget needed: nothing else is asked, and no advance", () => {
    expect(ok({ ...ext, budgetNeeded: false })).toBe(true);
    expect(ok({ ...int, budgetNeeded: false, budgetItems: undefined })).toBe(true);
    expect(ok({ ...ext, budgetNeeded: false, advance: { amount: 100, purpose: "Fee" } })).toBe(false);
  });
  it("a budget needs an amount: an external one the estimate, an internal one its items", () => {
    expect(ok({ ...ext, budgetNeeded: true })).toBe(false);
    expect(ok({ ...ext, budgetNeeded: true, estimatedBudget: 8000 })).toBe(true);
    expect(ok({ ...int, budgetNeeded: true, budgetItems: [] })).toBe(false);
  });
  it("an advance needs an amount and purpose, and can't exceed the budget", () => {
    const e = { ...ext, budgetNeeded: true, estimatedBudget: 8000 };
    expect(ok({ ...e, advance: { amount: 5000, purpose: "Registration" } })).toBe(true);
    expect(ok({ ...e, advance: { amount: 9000, purpose: "Registration" } })).toBe(false);
    expect(ok({ ...e, advance: { amount: 5000, purpose: "" } })).toBe(false);
    expect(ok({ ...int, advance: { amount: 6000, purpose: "Hall" } })).toBe(false);
  });
});
