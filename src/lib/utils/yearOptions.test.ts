import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { FIRST_RECORD_YEAR, recordYearOptions } from "./yearOptions";

describe("recordYearOptions", () => {
  it("runs from the first record year to this year", () => {
    expect(recordYearOptions(new Date("2026-06-01T06:30:00Z"))).toEqual([2024, 2025, 2026]);
    expect(recordYearOptions(new Date("2027-03-01T06:30:00Z"))).toEqual([2024, 2025, 2026, 2027]);
  });

  it("turns to the new year at midnight in India, not in UTC", () => {
    // 31/12/2026 19:00 UTC = 01/01/2027 00:30 IST
    expect(recordYearOptions(new Date("2026-12-31T19:00:00Z")).at(-1)).toBe(2027);
    // 31/12/2026 18:00 UTC = 31/12/2026 23:30 IST
    expect(recordYearOptions(new Date("2026-12-31T18:00:00Z")).at(-1)).toBe(2026);
  });

  it("always has the first record year", () => {
    expect(recordYearOptions(new Date("2020-01-01T06:30:00Z"))).toEqual([FIRST_RECORD_YEAR]);
  });

  it("no screen keeps a fixed Year list that stops at a past year", () => {
    const out = execSync("git grep -nE 'const YEARS = \\[20[0-9]{2}' -- 'src/*.ts' 'src/*.tsx' || true", { encoding: "utf8" });
    expect(out.trim()).toBe("");
    expect(readFileSync(new URL("./yearOptions.ts", import.meta.url), "utf8")).toContain("getISTParts");
  });

  it("server code takes today and this year from India time, not the UTC clock", () => {
    // A Vercel function runs on UTC: until 05:30 IST it is still yesterday (and on 1 January, last year).
    const utcToday = execSync("git grep -nE 'new Date\\(\\)\\.toISOString\\(\\)\\.(slice\\(0, ?(4|7|10)\\)|split\\(\"T\"\\)\\[0\\])|new Date\\(\\)\\.getFullYear\\(\\)\\}-01-01' -- 'src/app/api/*' 'src/lib/*' ':!*.test.ts' ':!*testutil*' || true", { encoding: "utf8" });
    expect(utcToday.trim()).toBe("");
  });
});
