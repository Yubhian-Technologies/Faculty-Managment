import { describe, expect, it } from "vitest";
import { HOLIDAY_IMPORT_COLUMNS, parseHolidayDate, parseHolidayKind, parseOutingFlag } from "./holidayImportColumns";

describe("parseHolidayDate", () => {
  it("reads day first", () => {
    expect(parseHolidayDate("15/08/2026")).toBe("2026-08-15");
    expect(parseHolidayDate("05/08/2026")).toBe("2026-08-05"); // not 8 May
    expect(parseHolidayDate("5-8-2026")).toBe("2026-08-05");
    expect(parseHolidayDate("15.08.2026")).toBe("2026-08-15");
    expect(parseHolidayDate("15 08 2026")).toBe("2026-08-15");
  });
  it("still reads Excel date cells (YYYY-MM-DD)", () => {
    expect(parseHolidayDate("2026-08-15")).toBe("2026-08-15");
  });
  it("refuses impossible or other formats", () => {
    expect(parseHolidayDate("31/02/2026")).toBe("");
    expect(parseHolidayDate("13/13/2026")).toBe("");
    expect(parseHolidayDate("Aug 15 2026")).toBe("");
    expect(parseHolidayDate("")).toBe("");
  });
});

describe("parseOutingFlag", () => {
  it("reads the outing flag, blank meaning not stated", () => {
    expect(parseOutingFlag(undefined)).toBeUndefined();
    expect(parseOutingFlag("Yes")).toBe(true);
    expect(parseOutingFlag("no")).toBe(false);
    expect(parseOutingFlag("maybe")).toBeNull();
  });
});

describe("HOLIDAY_IMPORT_COLUMNS", () => {
  it("has no Category or Applies To column - an import is the regular holiday list", () => {
    const keys = HOLIDAY_IMPORT_COLUMNS.map((c) => c.key);
    expect(keys).not.toContain("category");
    expect(keys).not.toContain("appliesTo");
  });
});

describe("parseHolidayKind", () => {
  it("blank or General = GENERAL, Special = SPECIAL, anything else refused", () => {
    expect(parseHolidayKind("")).toBe("GENERAL");
    expect(parseHolidayKind("General Holiday")).toBe("GENERAL");
    expect(parseHolidayKind(" special ")).toBe("SPECIAL");
    expect(parseHolidayKind("Bandh")).toBeNull();
  });
});
