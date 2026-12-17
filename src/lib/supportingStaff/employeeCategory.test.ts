import { describe, expect, it } from "vitest";
import { matchStaffEmployeeCategory, staffEmployeeCategoryLabel } from "./employeeCategory";

describe("matchStaffEmployeeCategory (spreadsheet cell -> stored value)", () => {
  it.each([
    ["Regular", "REGULAR"], ["regular", "REGULAR"], [" REGULAR ", "REGULAR"],
    ["Voucher", "VOUCHER"], ["VOUCHER", "VOUCHER"], ["voucher", "VOUCHER"],
    ["Vocher", "VOUCHER"], // the common misspelling is accepted
  ])("%j -> %s", (raw, expected) => {
    expect(matchStaffEmployeeCategory(raw)).toBe(expected);
  });

  it.each(["", "   ", "Contract", "Visiting", "Part Time", "Permanent", "reg"])("%j is not a category", (raw) => {
    expect(matchStaffEmployeeCategory(raw)).toBeUndefined();
  });

  it("blank / missing is simply undefined", () => {
    expect(matchStaffEmployeeCategory(undefined)).toBeUndefined();
    expect(matchStaffEmployeeCategory(null)).toBeUndefined();
  });
});

describe("staffEmployeeCategoryLabel", () => {
  it("labels the two values and shows nothing for none / unknown", () => {
    expect(staffEmployeeCategoryLabel("REGULAR")).toBe("Regular");
    expect(staffEmployeeCategoryLabel("VOUCHER")).toBe("Voucher");
    expect(staffEmployeeCategoryLabel(undefined)).toBeUndefined();
    expect(staffEmployeeCategoryLabel("PERMANENT")).toBeUndefined();
  });
});
