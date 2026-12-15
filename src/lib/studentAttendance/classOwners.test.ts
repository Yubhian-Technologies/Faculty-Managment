import { describe, expect, it } from "vitest";
import { matchingClasses } from "./classFilter";
import { classRows } from "./classOwners";

const departments = [
  { id: "cse", name: "CSE" },
  { id: "cs", name: "Cyber", parentDepartmentId: "cse" },
  { id: "eng", name: "BS-English", assignedYears: [1], managedDepartments: ["CSE"], secondaryDepartments: ["CSE", "Cyber"] },
  { id: "ai", name: "AI" },
  { id: "aids", name: "AIDS", parentDepartmentId: "ai" },
  { id: "math", name: "BS-Maths", assignedYears: [1], managedDepartments: ["AI"] },
];
const courses = [
  { id: "c-eng", name: "B.Tech", departmentId: "eng", catalogId: "bt" },
  { id: "c-math", name: "B.Tech", departmentId: "math", catalogId: "bt" },
  { id: "c-cse", name: "B.Tech", departmentId: "cse", catalogId: "bt" },
  { id: "c-pg", name: "M.Tech", departmentId: "cse", catalogId: "mt" },
];
const sec = (id: string, department: string, year: number, courseId: string) => ({ id, name: id, department, year, courseId });
const rows = classRows(
  [
    sec("cse1", "CSE", 1, "c-eng"),
    sec("cse2", "CSE", 2, "c-cse"),
    sec("pg1", "CSE", 1, "c-pg"),
    sec("cyber1", "Cyber", 1, "c-eng"),
    // Filed on the shared-year course document by mistake: a II year class is still not BS-English's.
    sec("cyber2", "Cyber", 2, "c-eng"),
    sec("aids1", "AIDS", 1, "c-math"),
  ],
  departments,
  courses
);
const of = (department: string) => matchingClasses(rows, { department }).map((r) => r.id);

describe("which departments run a class", () => {
  it("gives a shared-year department the first year of the branches it manages or cross-lists", () => {
    expect(of("BS-English")).toEqual(["cse1", "cyber1"]);
  });

  it("leaves every branch its own sections", () => {
    expect(of("CSE")).toEqual(["cse1", "cse2", "pg1"]);
    expect(of("Cyber")).toEqual(["cyber1", "cyber2"]);
  });

  it("does not fold a sub-department into a parent that has sections of its own", () => {
    expect(of("CSE")).not.toContain("cyber1");
  });

  it("gives a parent with no sections of its own its sub-departments' classes, and follows them for the shared year", () => {
    expect(of("AI")).toEqual(["aids1"]);
    expect(of("BS-Maths")).toEqual(["aids1"]);
    expect(of("AIDS")).toEqual(["aids1"]);
  });
});
