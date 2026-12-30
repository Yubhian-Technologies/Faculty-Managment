import { describe, expect, it } from "vitest";
import { categoryMismatchError, categorySetOf, cleanEmployeeCategories, designationAllowsCategory, designationsForCategory } from "./categoryMap";

describe("designations by Employee Category", () => {
  it("a designation with no list is open to every category (all existing entries)", () => {
    expect(designationAllowsCategory(undefined, "CONTRACT")).toBe(true);
    expect(designationAllowsCategory([], "GAD")).toBe(true);
    expect(designationAllowsCategory(["REGULAR"], undefined)).toBe(true); // no category chosen yet
  });
  it("a list narrows the picker to its categories, keeping the unlisted ones", () => {
    const items = [
      { name: "Professor", employeeCategories: ["REGULAR", "CONTRACT"] },
      { name: "Professor of Practice", employeeCategories: ["PROFESSOR_OF_PRACTICE"] },
      { name: "Assistant Professor" },
    ];
    expect(designationsForCategory(items, "CONTRACT").map((d) => d.name)).toEqual(["Professor", "Assistant Professor"]);
    expect(designationsForCategory(items, "PROFESSOR_OF_PRACTICE").map((d) => d.name)).toEqual(["Professor of Practice", "Assistant Professor"]);
    expect(designationsForCategory(items, "").map((d) => d.name)).toHaveLength(3);
  });
  it("cleans a list from a request and explains a mismatch", () => {
    expect(cleanEmployeeCategories(["REGULAR", "bogus", "REGULAR", "GAD"])).toEqual(["REGULAR", "GAD"]);
    expect(cleanEmployeeCategories("REGULAR")).toBeNull();
    expect(categoryMismatchError("Professor", ["REGULAR"], "VISITING")).toMatch(/Regular only/);
    expect(categoryMismatchError("Professor", [], "VISITING")).toBeNull();
  });
});

describe("supporting staff designations by Employee Category (Regular / Voucher)", () => {
  it("uses the staff list for Technical / Non-Technical catalogs", () => {
    expect(categorySetOf("TECHNICAL")).toBe("STAFF");
    expect(categorySetOf("FACULTY")).toBe("FACULTY");
    expect(cleanEmployeeCategories(["VOUCHER", "CONTRACT", "REGULAR"], "STAFF")).toEqual(["VOUCHER", "REGULAR"]);
    expect(categoryMismatchError("Lab Assistant", ["REGULAR"], "VOUCHER", "STAFF")).toMatch(/Regular only.*Voucher/);
    expect(categoryMismatchError("Lab Assistant", undefined, "VOUCHER", "STAFF")).toBeNull();
  });
});
