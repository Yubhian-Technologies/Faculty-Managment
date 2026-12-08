import { describe, expect, it } from "vitest";
import { holidayYearTable, splitHolidays } from "./holidayYearTable";

describe("holidayYearTable", () => {
  it("lists all twelve months of one year, one row per date", () => {
    const table = holidayYearTable(
      [
        { ymd: "2027-08-15", name: "Independence Day" },
        { ymd: "2027-08-15", name: "Eid Milad-un-Nabi" },
        { ymd: "2027-08-13", name: "Varalakshmi Vratham" },
        { ymd: "2026-08-15", name: "Last year" },
      ],
      "2027"
    );
    expect(table).toHaveLength(12);
    expect(table[1].rows).toEqual([]);
    expect(table[7].rows.map((r) => [r.ymd, r.weekday, r.items.length])).toEqual([
      ["2027-08-13", "Friday", 1],
      ["2027-08-15", "Sunday", 2],
    ]);
  });
});

describe("splitHolidays", () => {
  it("keeps special holidays apart and gives general Sunday ones their own list", () => {
    const { regular, sunday, special } = splitHolidays(
      [
        { ymd: "2026-11-08", id: "sunday" },
        { ymd: "2026-01-14", id: "plain" },
        { ymd: "2026-02-15", id: "special-sunday", holidayKind: "SPECIAL" as const },
        { ymd: "2027-01-14", id: "next-year" },
      ],
      "2026"
    );
    expect([regular, sunday, special].map((l) => l.map((h) => h.id))).toEqual([["plain"], ["sunday"], ["special-sunday"]]);
  });
});
