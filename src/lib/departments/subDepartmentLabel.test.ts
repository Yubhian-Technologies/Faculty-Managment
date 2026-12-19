import { describe, expect, it } from "vitest";
import { decorateContextLabels, subDepartmentDisplayName } from "./subDepartmentLabel";

const it_ = { id: "it", name: "Information Technology", code: "IT" };
const csbs = { id: "cs", name: "Computer Science and Business System", code: "CS&BS", parentDepartmentId: "it" };
const cse = { id: "cse", name: "COMPUTER SCIENCE AND ENGINEERING", code: "CSE" };
const cyber = { id: "cy", name: "CSE [CYBER SECURITY]", code: "CS", parentDepartmentId: "cse" };
const bs = { id: "bs", name: "Basic Science", code: "BS" };
const bsPhy = { id: "bp", name: "Basic Science - Physics", code: "BSP", parentDepartmentId: "bs" };
const all = [it_, csbs, cse, cyber, bs, bsPhy];

describe("subDepartmentDisplayName", () => {
  it("shows a sub-department whose name does not say its parent as Parent (Child)", () => {
    expect(subDepartmentDisplayName("Computer Science and Business System", all)).toBe("IT (Computer Science & Business System)");
  });
  it("leaves one whose name already names its parent, and every top-level department", () => {
    expect(subDepartmentDisplayName("CSE [CYBER SECURITY]", all)).toBe("CSE [CYBER SECURITY]");
    expect(subDepartmentDisplayName("Basic Science - Physics", all)).toBe("Basic Science - Physics");
    expect(subDepartmentDisplayName("Information Technology", all)).toBe("Information Technology");
    expect(subDepartmentDisplayName("Unknown", all)).toBe("Unknown");
  });
});

describe("decorateContextLabels", () => {
  const deptOf = (key: string) => (key.startsWith("HOD:") ? key.slice(4) : null);
  it("rewrites only the sub-department's entry", () => {
    const out = decorateContextLabels([
      { key: "HOD:Information Technology", label: "Head of the Department - Information Technology" },
      { key: "HOD:Computer Science and Business System", label: "Head of the Department - Computer Science and Business System" },
      { key: "ME", label: "My Work" },
    ], deptOf, all);
    expect(out.map((c) => c.label)).toEqual([
      "Head of the Department - Information Technology",
      "Head of the Department - IT (Computer Science & Business System)",
      "My Work",
    ]);
  });
  it("is a no-op before the departments are known", () => {
    const ctx = [{ key: "HOD:X", label: "Head of the Department - X" }];
    expect(decorateContextLabels(ctx, deptOf, [])).toBe(ctx);
  });
});
