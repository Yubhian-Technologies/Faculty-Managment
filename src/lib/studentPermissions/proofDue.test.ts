import { describe, expect, it } from "vitest";
import { clampLimits, proofDueDateOf, resolveProofDue } from "./rules";
import { setProofDueForType } from "./ruleSetOps";
import { DEFAULT_PROOF_DUE } from "./types";

// A proof-after-event permission gets a due date: N days after its last covered day, set per type, by the department
// (when the college lets it) or the college. 0 days = no deadline. Reminders can be switched off per type too.

describe("resolveProofDue", () => {
  it("is 7 days with reminders when nothing is configured", () => {
    expect(resolveProofDue([undefined, undefined], ["external-participation.sports", "external-participation"])).toEqual(DEFAULT_PROOF_DUE);
    expect(DEFAULT_PROOF_DUE).toEqual({ days: 7, remind: true });
  });

  it("the item beats its group, which beats the level's general rule", () => {
    const l = { proofDue: { days: 5, remind: true }, proofDueByType: { "external-participation": { days: 3, remind: true }, "external-participation.sports": { days: 10, remind: false } } };
    expect(resolveProofDue([l], ["external-participation.sports", "external-participation"])).toEqual({ days: 10, remind: false });
    expect(resolveProofDue([l], ["external-participation.hackathons", "external-participation"])).toEqual({ days: 3, remind: true });
    expect(resolveProofDue([l], ["certifications.nptel", "certifications"])).toEqual({ days: 5, remind: true });
  });

  it("the department's rule beats the college's, a general department rule included (same order as proof required)", () => {
    const dept = { proofDue: { days: 2, remind: true } };
    const college = { proofDueByType: { "external-participation": { days: 14, remind: true } } };
    expect(resolveProofDue([dept, college], ["external-participation.sports", "external-participation"])).toEqual({ days: 2, remind: true });
    const deptType = { proofDueByType: { "external-participation": { days: 4, remind: false } } };
    expect(resolveProofDue([deptType, college], ["external-participation.sports", "external-participation"])).toEqual({ days: 4, remind: false });
  });
});

describe("proofDueDateOf", () => {
  it("is the last covered day plus the days, and nothing for 0 days or no days", () => {
    expect(proofDueDateOf(["2026-12-22", "2026-12-24", "2026-12-23"], 7)).toBe("2026-12-31");
    expect(proofDueDateOf(["2026-12-28"], 7)).toBe("2027-01-04");
    expect(proofDueDateOf(["2026-12-22"], 0)).toBeUndefined();
    expect(proofDueDateOf([], 7)).toBeUndefined();
  });
});

describe("proof due settings are kept in range", () => {
  it("clamps days to 0-90, keeps known types only and drops junk", () => {
    expect(clampLimits({ proofDue: { days: 500, remind: true }, proofDueByType: { "external-participation": { days: -3, remind: false }, nonsense: { days: 4, remind: true } } } as never))
      .toEqual({ proofDue: { days: 90, remind: true }, proofDueByType: { "external-participation": { days: 0, remind: false } } });
    expect(clampLimits({ proofDue: { days: "x" } } as never)).toEqual({});
  });
});

describe("setProofDueForType", () => {
  it("sets, replaces and (undefined) clears one type; '*' is the general rule", () => {
    let rs = setProofDueForType(undefined, "external-participation", { days: 3, remind: true });
    expect(rs.limits?.proofDueByType).toEqual({ "external-participation": { days: 3, remind: true } });
    rs = setProofDueForType(rs, "*", { days: 9, remind: false });
    expect(rs.limits?.proofDue).toEqual({ days: 9, remind: false });
    rs = setProofDueForType(rs, "external-participation", undefined);
    expect(rs.limits?.proofDueByType).toBeUndefined();
    rs = setProofDueForType(rs, "*", undefined);
    expect(rs.limits).toBeUndefined();
  });
});
