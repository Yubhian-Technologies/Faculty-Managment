import { describe, expect, it } from "vitest";
import { EMPLOYEE_CATEGORY_VALUES } from "@/types/core";
import { ADMIN_GROUP_CATEGORIES, COLLEGE_GROUP_CATEGORIES, facultyGroupOf, noAcademicWorkMessage } from "./facultyGroup";

describe("faculty groups", () => {
  it("puts every Employee Category in exactly one group", () => {
    const listed = [...COLLEGE_GROUP_CATEGORIES, ...ADMIN_GROUP_CATEGORIES, "REGULAR"];
    expect([...listed].sort()).toEqual([...EMPLOYEE_CATEGORY_VALUES].sort());
  });
  it("treats a missing category as Department", () => {
    expect(facultyGroupOf({})).toBe("DEPT");
    expect(facultyGroupOf({ employeeCategory: "REGULAR" })).toBe("DEPT");
  });
  it("groups College and Admin categories", () => {
    expect(facultyGroupOf({ employeeCategory: "VISITING" })).toBe("COLLEGE");
    expect(facultyGroupOf({ employeeCategory: "SBTET" })).toBe("COLLEGE");
    expect(facultyGroupOf({ employeeCategory: "HEAD_OFFICE" })).toBe("ADMIN");
  });
  it("moves a Regular person marked Office-Only to College", () => {
    expect(facultyGroupOf({ employeeCategory: "REGULAR", officeOnly: { reason: "Admin work" } })).toBe("COLLEGE");
  });
  it("says why academic work is refused", () => {
    expect(noAcademicWorkMessage({ employeeCategory: "REGULAR" }, "A")).toBeNull();
    expect(noAcademicWorkMessage({ employeeCategory: "GAD" }, "A")).toBeNull(); // the college's switch is off
    expect(noAcademicWorkMessage({ employeeCategory: "GAD" }, "A", true)).toBe("A is Faculty - Admin (GAD) and can't be given academic work.");
  });
});
