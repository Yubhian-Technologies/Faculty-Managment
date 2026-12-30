import { describe, expect, it } from "vitest";
import { canAddOfficeOnly, categoriesInGroup, categoryGroupOf, employmentGroupsFor, facultyGroupOf } from "./facultyGroup";

describe("Employment Group -> Employee Category", () => {
  it("each group lists its own categories", () => {
    expect(categoriesInGroup("DEPT")).toEqual(["REGULAR"]);
    expect(categoriesInGroup("COLLEGE")).toEqual(["PROFESSOR_OF_PRACTICE", "ASST_PROF_OF_PRACTICE", "VISITING", "CONTRACT", "PART_TIME", "SBTET"]);
    expect(categoriesInGroup("ADMIN")).toEqual(["GAD", "HEAD_OFFICE"]);
  });
  it("the group is worked out from the category, exactly as before (nothing stored)", () => {
    for (const c of ["REGULAR", "CONTRACT", "VISITING", "GAD", "HEAD_OFFICE", undefined]) {
      expect(categoryGroupOf(c)).toBe(facultyGroupOf({ employeeCategory: c }));
    }
    // Office-Only = Regular + the mark: still the College group.
    expect(facultyGroupOf({ employeeCategory: "REGULAR", officeOnly: { reason: "Added as Office-Only Faculty" } })).toBe("COLLEGE");
  });
  it("the College Office chooses College or Admin only; Office-Only is for the Office, Principal and VP", () => {
    expect(employmentGroupsFor("COLLEGE_OFFICE")).toEqual(["COLLEGE", "ADMIN"]);
    expect(employmentGroupsFor("HOD")).toEqual(["DEPT", "COLLEGE", "ADMIN"]);
    expect(canAddOfficeOnly("COLLEGE_OFFICE")).toBe(true);
    expect(canAddOfficeOnly("PRINCIPAL")).toBe(true);
    expect(canAddOfficeOnly("HOD")).toBe(false);
  });
});
