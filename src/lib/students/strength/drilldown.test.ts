import { describe, expect, it } from "vitest";
import { filterStrengthStudents } from "./drilldown";
import type { CatalogCourse } from "./aggregate";
import type { StrengthRow } from "./types";

const COURSES: CatalogCourse[] = [
  { id: "c1", name: "Bachelor of Technology" },
];

const ROWS: StrengthRow[] = [
  {
    id: "s1",
    rollNumber: "25PA1A0102",
    name: "Asha",
    department: "Civil Engineering",
    courseId: "c1",
    year: 2,
    section: "",
    status: "REGULAR",
  },
  {
    id: "s2",
    rollNumber: "25PA1A0101",
    name: "Bala",
    department: "Civil Engineering",
    courseId: "c1",
    year: 2,
    section: "CE-A",
    status: "REGULAR",
  },
  {
    id: "s3",
    rollNumber: "26PA1A0501",
    name: "Chitra",
    department: "Basic Science - English",
    secondaryDepartment: "Civil Engineering",
    courseId: "c1",
    year: 1,
    section: "",
    status: "REGULAR",
  },
  {
    id: "s4",
    rollNumber: "22PA1A0101",
    name: "Graduated Student",
    department: "Civil Engineering",
    courseId: "c1",
    year: 2,
    section: "",
    status: "GRADUATED",
  },
  {
    id: "s5",
    rollNumber: "25PA1A0557",
    name: "Detained Student",
    department: "Civil Engineering",
    courseId: "c1",
    year: 2,
    section: "",
    status: "DETAINED",
  },
];

describe("filterStrengthStudents", () => {
  it("returns only unplaced enrolled students for a NO SECTION cell with Regd. No and Department", () => {
    const out = filterStrengthStudents(ROWS, COURSES, {
      program: "bachelor of technology",
      branch: "civil engineering",
      year: 2,
      unplaced: true,
      status: "ENROLLED",
    });
    expect(out).toEqual([
      {
        id: "s1",
        rollNumber: "25PA1A0102",
        name: "Asha",
        department: "Civil Engineering",
        course: "Bachelor of Technology",
        year: 2,
        section: "",
        batch: "",
        status: "REGULAR",
      },
    ]);
  });

  it("uses effective branch (secondaryDepartment) and includes filedDepartment when shared", () => {
    const out = filterStrengthStudents(ROWS, COURSES, {
      program: "bachelor of technology",
      branch: "civil engineering",
      unplaced: true,
      status: "ENROLLED",
    });
    expect(out.map((s) => ({ id: s.id, rollNumber: s.rollNumber, department: s.department, filedDepartment: s.filedDepartment }))).toEqual([
      { id: "s1", rollNumber: "25PA1A0102", department: "Civil Engineering", filedDepartment: undefined },
      { id: "s3", rollNumber: "26PA1A0501", department: "Civil Engineering", filedDepartment: "Basic Science - English" },
    ]);
  });

  it("filters by recorded sectionNames when inspecting a named section", () => {
    const out = filterStrengthStudents(ROWS, COURSES, {
      program: "bachelor of technology",
      branch: "civil engineering",
      year: 2,
      unplaced: false,
      sectionNames: ["CE-A"],
      status: "ENROLLED",
    });
    expect(out.map((s) => s.id)).toEqual(["s2"]);
  });
});
