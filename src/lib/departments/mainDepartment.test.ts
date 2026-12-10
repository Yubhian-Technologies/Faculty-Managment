import { describe, expect, it } from "vitest";
import { mainDepartmentName } from "@/lib/departments/mainDepartment";

const depts = [
  { id: "ai", name: "ARTIFICIAL INTELLIGENCE" },
  { id: "aiml", name: "ARTIFICIAL INTELLIGENCE & MACHINE LEARNING", parentDepartmentId: "ai" },
  { id: "aids", name: "ARTIFICIAL INTELLIGENCE & DATA SCIENCE", parentDepartmentId: "ai" },
  { id: "cse", name: "CSE" },
];

describe("mainDepartmentName", () => {
  it("gives a sub-department's main department", () => {
    expect(mainDepartmentName(depts, "ARTIFICIAL INTELLIGENCE & MACHINE LEARNING")).toBe("ARTIFICIAL INTELLIGENCE");
    expect(mainDepartmentName(depts, "artificial intelligence & data science")).toBe("ARTIFICIAL INTELLIGENCE");
  });
  it("keeps a main department as it is", () => {
    expect(mainDepartmentName(depts, "CSE")).toBe("CSE");
  });
  it("never blanks the name: unknown department, missing parent, loop", () => {
    expect(mainDepartmentName(depts, "UNKNOWN")).toBe("UNKNOWN");
    expect(mainDepartmentName([{ id: "x", name: "X", parentDepartmentId: "gone" }], "X")).toBe("X");
    expect(mainDepartmentName([{ id: "a", name: "A", parentDepartmentId: "b" }, { id: "b", name: "B", parentDepartmentId: "a" }], "A")).toBeTruthy();
    expect(mainDepartmentName(depts, undefined)).toBe("");
  });
});
