import { describe, expect, it } from "vitest";
import { admissionCategoryLabel, courseYearLabel, semesterOfYear, studentEntryType } from "./principalView";

describe("admissionCategoryLabel", () => {
  it("groups every spelling found in the live rosters", () => {
    for (const t of ["Convenor", "CONVENER", "Convener", "CONV", "CAT-A(FR)"]) expect(admissionCategoryLabel(t)).toBe("CAT-A(FR)");
    for (const t of ["Direct", "CAT-A(NFR)"]) expect(admissionCategoryLabel(t)).toBe("CAT-A(NFR)");
    for (const t of ["Management", "MGMT", "BCAT", "CAT-B", "Cat-B", "Cat-B Mq"]) expect(admissionCategoryLabel(t)).toBe("CAT-B");
  });
  it("leaves other types under their own name", () => {
    expect(["SPOT", "Spot", "Spot Admission"].map(admissionCategoryLabel)).toEqual(["Spot Admission", "Spot Admission", "Spot Admission"]);
    expect(["NRI", "Regular", " ", undefined].map(admissionCategoryLabel)).toEqual(["NRI", "Regular", "", ""]);
  });
});

describe("studentEntryType", () => {
  it("reads lateral entry from either field; blank is Regular", () => {
    for (const s of [{ studentType: "Lateral" }, { studentType: "LE" }, { studentType: "Lateral Entry" }, { admissionType: "Lateral" }])
      expect(studentEntryType(s)).toBe("Lateral");
    for (const s of [{}, { studentType: "REGULAR" }, { studentType: "SPOT" }]) expect(studentEntryType(s)).toBe("Regular");
  });
});

describe("courseYearLabel", () => {
  const depts = [{ name: "Computer Science and Engineering", code: "CSE" }];
  const base = { course: "Bachelor of Technology", department: "Computer Science and Engineering", year: 3 };
  it("writes course, year and section once", () => {
    expect(courseYearLabel({ ...base, section: "CSE-A" }, depts)).toBe("III B.Tech · CSE-A");
    expect(courseYearLabel({ ...base, section: "A" }, depts)).toBe("III B.Tech · CSE-A");
    expect(courseYearLabel(base, depts)).toBe("III B.Tech · CSE");
    expect(courseYearLabel({}, depts)).toBe("");
    expect(courseYearLabel({ ...base, section: "CSE-A", semesterOfYear: 2 }, depts)).toBe("III B.Tech II Sem · CSE-A");
    expect([1, 2, 5, 6].map(semesterOfYear)).toEqual([1, 2, 1, 2]);
  });
});
