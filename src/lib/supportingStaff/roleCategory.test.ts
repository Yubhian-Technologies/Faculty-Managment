import { describe, expect, it } from "vitest";
import { canRoleAccessStaff, canRoleEditStaff, canRoleViewStaff } from "./roleCategory";

describe("viewing", () => {
  it("lets the College Office see Department staff without letting it edit them", () => {
    const dept = { staffGroup: "DEPT" };
    expect(canRoleViewStaff("COLLEGE_OFFICE", dept)).toBe(true);
    expect(canRoleAccessStaff("COLLEGE_OFFICE", dept)).toBe(false);
    expect(canRoleEditStaff("COLLEGE_OFFICE", dept)).toBe(false);
    expect(canRoleViewStaff("HOD", { staffGroup: "ADMIN" })).toBe(false);
  });
});
