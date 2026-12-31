import { describe, expect, it } from "vitest";
import { batchLockBlock, cleanTerm, enrollmentId, inchargeCovers, studentBlock } from "./enrollmentRules";

describe("open elective enrollment rules", () => {
  it("id is per group, so another subject of the group reuses it", () => {
    expect(enrollmentId("g1", "2026-27", 5, "st1")).toBe("g1__2026-27__s5__st1");
  });
  it("cleanTerm validates year and semester", () => {
    expect(cleanTerm("2026-27", "5")).toEqual({ ok: true, academicYear: "2026-27", semester: 5 });
    expect(cleanTerm("2026", 5).ok).toBe(false);
    expect(cleanTerm("2026-27", 0).ok).toBe(false);
  });
  it("only Regular students enroll", () => {
    expect(studentBlock("REGULAR")).toBeNull();
    expect(studentBlock(undefined)).toBeNull();
    expect(studentBlock("DETAINED")).toBe("Detained");
    expect(studentBlock("GRADUATED")).toBe("Not a current student");
  });
  it("incharge covers only their department + year", () => {
    const cells = [{ departmentName: "CSE", year: 3 }];
    expect(inchargeCovers(cells, { department: "CSE", year: 3 })).toBe(true);
    expect(inchargeCovers(cells, { department: "CSE", year: 2 })).toBe(false);
    expect(inchargeCovers(cells, { department: "ECE", year: 3 })).toBe(false);
  });
  it("a batch with a faculty takes a late joiner but cannot lose or swap students", () => {
    const locked = new Set(["B1"]);
    expect(batchLockBlock("", "B1", locked)).toBeNull();
    expect(batchLockBlock("B1", "", locked)).toMatch(/B1/);
    expect(batchLockBlock("B1", "B2", locked)).toMatch(/B1/);
    expect(batchLockBlock("B2", "B1", locked)).toMatch(/B1/);
    expect(batchLockBlock("", "B2", locked)).toBeNull();
    expect(batchLockBlock("B2", "B3", locked)).toBeNull();
    expect(batchLockBlock("B1", "B1", locked)).toBeNull();
  });
});
