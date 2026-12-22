import { describe, expect, it } from "vitest";
import { allOfficeUnits, builtInOfficeUnits, cleanOfficeUnits, isOfficeUnitName } from "./officeUnits";

const departments = ["Computer Science and Engineering", "Information Technology"];

describe("office units", () => {
  it("has the built-in units with a head login", () => {
    expect(builtInOfficeUnits()).toEqual(expect.arrayContaining(["Exam Cell", "Library"]));
  });

  it("keeps the college's own units, tidied and without repeats", () => {
    const r = cleanOfficeUnits(["  IQAC ", "iqac", "Accounts   Section", ""], departments);
    expect(r).toEqual({ ok: true, units: ["IQAC", "Accounts Section"] });
  });

  it("drops a built-in name (it is always there) rather than storing it twice", () => {
    expect(cleanOfficeUnits(["exam cell", "IQAC"], departments)).toEqual({ ok: true, units: ["IQAC"] });
  });

  it("refuses an academic department's name, a too-long name and a non-list", () => {
    expect(cleanOfficeUnits(["information technology"], departments)).toMatchObject({ ok: false });
    expect(cleanOfficeUnits(["x".repeat(61)], departments)).toMatchObject({ ok: false });
    expect(cleanOfficeUnits("IQAC", departments)).toMatchObject({ ok: false });
  });

  it("tells whether a department string is an office unit (built-in or the college's own)", () => {
    expect(isOfficeUnitName("Exam Cell", [])).toBe(true);
    expect(isOfficeUnitName("iqac", ["IQAC"])).toBe(true);
    expect(isOfficeUnitName("Information Technology", ["IQAC"])).toBe(false);
    expect(isOfficeUnitName("", ["IQAC"])).toBe(false);
    expect(allOfficeUnits(["IQAC", "exam cell"])).toEqual([...builtInOfficeUnits(), "IQAC"]);
  });
});
