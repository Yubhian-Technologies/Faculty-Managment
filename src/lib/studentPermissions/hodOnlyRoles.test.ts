import { describe, expect, it } from "vitest";
import { hodOnlyRoles, oversees } from "./roles";

describe("hodOnlyRoles (working as HOD)", () => {
  it("drops the Vice Principal / Principal and college-view roles of a login that is also an HOD", () => {
    const roles = hodOnlyRoles(["HOD", "VICE_PRINCIPAL", "PANEL_MEMBER"]);
    expect(roles).toEqual(["HOD", "PANEL_MEMBER"]);
    expect(oversees(roles)).toBe(false);
    expect(hodOnlyRoles(["HOD", "PRINCIPAL", "COLLEGE_OFFICE"])).toEqual(["HOD"]);
  });
  it("never narrows a login that is not an HOD (a Principal keeps the whole college)", () => {
    expect(hodOnlyRoles(["VICE_PRINCIPAL", "PANEL_MEMBER"])).toEqual(["VICE_PRINCIPAL", "PANEL_MEMBER"]);
    expect(hodOnlyRoles(["PRINCIPAL"])).toEqual(["PRINCIPAL"]);
  });
});
