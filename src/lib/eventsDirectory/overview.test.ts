import { describe, expect, it } from "vitest";
import { buildOverviewRows, matchesDateRange } from "./overview";

describe("matchesDateRange", () => {
  it("passes everything when no date filter is set", () => {
    expect(matchesDateRange("", "", "", "")).toBe(true);
    expect(matchesDateRange("2025", "", "", "")).toBe(true);
  });

  it("matches overlapping YYYY-MM-DD ranges inclusively", () => {
    expect(matchesDateRange("2026-06-10", "2026-06-12", "2026-06-01", "2026-06-30")).toBe(true);
    expect(matchesDateRange("2026-05-30", "2026-06-01", "2026-06-01", "2026-06-30")).toBe(true);
    expect(matchesDateRange("2026-06-30", "2026-07-02", "2026-06-01", "2026-06-30")).toBe(true);
    expect(matchesDateRange("2026-05-01", "2026-05-31", "2026-06-01", "2026-06-30")).toBe(false);
    expect(matchesDateRange("2026-07-01", "2026-07-05", "2026-06-01", "2026-06-30")).toBe(false);
  });

  it("supports open-ended from-only and to-only filters and single-day events", () => {
    expect(matchesDateRange("2026-06-15", "", "2026-06-01", "")).toBe(true);
    expect(matchesDateRange("2026-05-15", "", "2026-06-01", "")).toBe(false);
    expect(matchesDateRange("2026-06-15", "", "", "2026-06-30")).toBe(true);
    expect(matchesDateRange("2026-07-01", "", "", "2026-06-30")).toBe(false);
  });

  it("excludes dateless or year-only entries when a date range filter is active", () => {
    expect(matchesDateRange("", "", "2026-01-01", "")).toBe(false);
    expect(matchesDateRange("2026", "", "2026-01-01", "2026-12-31")).toBe(false);
  });
});

describe("buildOverviewRows", () => {
  it("groups rows contiguously by department (busiest first) and deduplicates co-conducted events", () => {
    const rows = buildOverviewRows([
      { eventKey: "e1", eventType: "Fdp", department: "CSE", role: "Participated" },
      { eventKey: "e2", eventType: "Fdp", department: "CSE", role: "Conducted" },
      { eventKey: "e2", eventType: "Fdp", department: "CSE", role: "Conducted" },
      { eventKey: "e3", eventType: "NPTEL/MOOCs", department: "CSE", role: "" },
      { eventKey: "e4", eventType: "Fdp", department: "IT", role: "Participated" },
      { eventKey: "e5", eventType: "Workshop", department: "IT", role: "Conducted" },
    ]);

    expect(rows).toEqual([
      { eventType: "Fdp", department: "CSE", participated: 1, conducted: 1, total: 2 },
      { eventType: "NPTEL/MOOCs", department: "CSE", participated: 0, conducted: 0, total: 1 },
      { eventType: "Fdp", department: "IT", participated: 1, conducted: 0, total: 1 },
      { eventType: "Workshop", department: "IT", participated: 0, conducted: 1, total: 1 },
    ]);
  });
});
