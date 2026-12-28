import { describe, expect, it } from "vitest";
import { employeeCategoriesFor, isOfficeOwnedFaculty } from "@/lib/faculty/facultyGroup";
import { canRoleAccessStaff, canRoleCreateSupportingStaff, canRoleEditStaff, canRoleMoveStaffGroup } from "@/lib/supportingStaff/roleCategory";
import { matchStaffCategory, matchStaffGroup, staffGroupOf } from "@/lib/supportingStaff/staffGroup";

describe("supporting staff groups", () => {
  it("keeps the old owner for records saved without a group", () => {
    expect(staffGroupOf({ staffCategory: "TECHNICAL" })).toBe("DEPT");
    expect(staffGroupOf({ staffCategory: "NON_TECHNICAL" })).toBe("COLLEGE");
    expect(staffGroupOf({ staffCategory: "TECHNICAL", staffGroup: "ADMIN" })).toBe("ADMIN");
  });
  it("reads sheet values", () => {
    expect(matchStaffGroup("admin")).toBe("ADMIN");
    expect(matchStaffGroup("Department")).toBe("DEPT");
    expect(matchStaffGroup("store")).toBeUndefined();
    expect(matchStaffCategory("Non-Technical")).toBe("NON_TECHNICAL");
    expect(matchStaffCategory("Technical Staff")).toBe("TECHNICAL");
  });
  it("gives the HOD Department staff and the College Office the rest", () => {
    const dept = { staffGroup: "DEPT", staffCategory: "NON_TECHNICAL" };
    const gad = { staffGroup: "COLLEGE", staffCategory: "TECHNICAL" };
    expect([canRoleAccessStaff("HOD", dept), canRoleAccessStaff("HOD", gad)]).toEqual([true, false]);
    expect([canRoleAccessStaff("COLLEGE_OFFICE", dept), canRoleAccessStaff("COLLEGE_OFFICE", gad)]).toEqual([false, true]);
    expect(canRoleEditStaff("PRINCIPAL", gad)).toBe(false);
    expect(canRoleCreateSupportingStaff("HOD", "NON_TECHNICAL", "DEPT")).toBe(true);
    expect(canRoleCreateSupportingStaff("HOD", "TECHNICAL", "ADMIN")).toBe(false);
    expect(canRoleCreateSupportingStaff("COLLEGE_OFFICE", "TECHNICAL", "ADMIN")).toBe(true);
    expect(canRoleCreateSupportingStaff("COLLEGE_OFFICE", "NON_TECHNICAL", "DEPT")).toBe(false);
    expect(canRoleCreateSupportingStaff("PRINCIPAL", "NON_TECHNICAL", "COLLEGE")).toBe(false);
  });
  it("lets only the College Office move someone into Admin", () => {
    expect(canRoleMoveStaffGroup("HOD", "DEPT", "COLLEGE")).toBe(true);
    expect(canRoleMoveStaffGroup("HOD", "DEPT", "ADMIN")).toBe(false);
    expect(canRoleMoveStaffGroup("COLLEGE_OFFICE", "COLLEGE", "ADMIN")).toBe(true);
    expect(canRoleMoveStaffGroup("PRINCIPAL", "COLLEGE", "ADMIN")).toBe(false);
  });
});

describe("faculty the College Office may add", () => {
  it("is College and Admin only", () => {
    expect(isOfficeOwnedFaculty({ employeeCategory: "REGULAR" })).toBe(false);
    expect(isOfficeOwnedFaculty({ employeeCategory: "GAD" })).toBe(true);
    const office = employeeCategoriesFor("COLLEGE_OFFICE").map(([k]) => k);
    expect(office).toContain("CONTRACT");
    expect(office).not.toContain("REGULAR");
    expect(employeeCategoriesFor("HOD").map(([k]) => k)).toContain("REGULAR");
  });
});
