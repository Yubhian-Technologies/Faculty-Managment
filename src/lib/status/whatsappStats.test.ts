import { describe, expect, it } from "vitest";
import { campaignRow, groupRows, istRangeToIso, parseRange, runRow, sumRows } from "./whatsappStats";

const college = { id: "c1", name: "VWU" };

describe("parseRange", () => {
  it("accepts a valid range and rejects bad ones", () => {
    expect(parseRange("2026-12-01", "2026-12-19")).toEqual({ from: "2026-12-01", to: "2026-12-19" });
    expect(parseRange("2026-12-19", "2026-12-01")).toBeNull();
    expect(parseRange("2026-12-01", null)).toBeNull();
    expect(parseRange("12/01/2026", "2026-12-19")).toBeNull();
    expect(parseRange("2026-01-01", "2026-12-19")).toBeNull(); // wider than 62 days
    expect(parseRange("2026-12-19", "2026-12-19")).not.toBeNull();
  });
});

describe("istRangeToIso", () => {
  it("covers the whole IST days", () => {
    expect(istRangeToIso({ from: "2026-12-19", to: "2026-12-19" })).toEqual({
      start: "2026-12-18T18:30:00.000Z", end: "2026-12-19T18:29:59.999Z",
    });
  });
});

describe("rows", () => {
  it("counts a run's delivered (incl. read), failed and awaiting", () => {
    const r = runRow(college, { date: "2026-12-18", status: "SENT", recipients: 10, students: 10, noNumber: 2, kind: "ABSENT_TODAY", counts: { total: 10, delivered: 5, read: 2, failed: 1 } }, "Period-wise Absence Alert");
    expect(r).toMatchObject({ total: 10, delivered: 7, read: 2, failed: 1, awaiting: 2, noNumber: 2 });
  });
  it("puts a Mid campaign on its IST day", () => {
    const r = campaignRow(college, { at: "2026-12-18T20:00:00.000Z", counts: { total: 4, delivered: 3, failed: 1 } });
    expect(r).toMatchObject({ date: "2026-12-19", kind: "MID_REPORT", total: 4, delivered: 3, failed: 1, awaiting: 0 });
  });
  it("sums and groups", () => {
    const a = runRow(college, { date: "2026-12-18", status: "SENT", recipients: 4, students: 4, counts: { total: 4, delivered: 4 } }, "A");
    const b = runRow(college, { date: "2026-12-19", status: "SENT", recipients: 6, students: 6, counts: { total: 6, delivered: 3, failed: 3 } }, "A");
    expect(sumRows([a, b])).toMatchObject({ total: 10, delivered: 7, failed: 3 });
    expect(groupRows([a, b], (r) => r.date).map((g) => [g.key, g.totals.total])).toEqual([["2026-12-18", 4], ["2026-12-19", 6]]);
  });
});
