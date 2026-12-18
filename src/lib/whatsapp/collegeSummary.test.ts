import { describe, expect, it } from "vitest";
import { campaignFigures, formatMetricPct, formatOutcomeSub, latestStatementGap, monthKeys, runFigures, summarizeMonth } from "./collegeSummary";

describe("collegeSummary", () => {
  it("computes delivered, awaiting delivery, and failed from run counts", () => {
    const f = runFigures({
      status: "SENT",
      recipients: 3503,
      counts: { total_recipients: 3503, delivered: 2000, read: 958, failed: 150, pending: 395 },
    });
    expect(f).toEqual({ total: 3503, sent: 0, delivered: 2958, read: 958, awaiting: 395, failed: 150 });
    expect(formatMetricPct(f.delivered, f.total)).toBe("84%");
    expect(formatMetricPct(f.awaiting, f.total)).toBe("11%");
    expect(formatMetricPct(f.failed, f.total)).toBe("4%");
  });

  it("treats FAILED runs without per-message counts as failed rather than awaiting delivery", () => {
    const f = runFigures({ status: "FAILED", recipients: 42, counts: null });
    expect(f.total).toBe(42);
    expect(f.failed).toBe(42);
    expect(f.awaiting).toBe(0);
    expect(f.delivered).toBe(0);
  });

  it("clamps awaiting to 0 if provider counts exceed total", () => {
    const f = runFigures({ status: "SENT", recipients: 10, counts: { total_recipients: 10, delivered: 8, read: 2, failed: 1 } });
    expect(f.awaiting).toBe(0);
  });

  it("puts a Mid marks report's messages in the same groups", () => {
    expect(campaignFigures({ at: "2026-12-01", counts: { total: 50, delivered: 30, read: 10, failed: 4, pending: 6 } }))
      .toEqual({ total: 50, delivered: 40, read: 10, failed: 4, awaiting: 6 });
  });

  it("adds up one month: automatic alerts and HOD Mid marks reports together, by message type", () => {
    const sum = summarizeMonth(
      [
        { kind: "LOW_ATTENDANCE", label: "Low Attendance", date: "2026-12-14", status: "SENT", recipients: 100, students: 102, noNumber: 2, counts: { total_recipients: 100, delivered: 70, read: 10, failed: 5, sent: 15 } },
        { kind: "ABSENT_TODAY", label: "Absence", date: "2026-12-10", status: "FAILED", recipients: 10, students: 13, noNumber: 3, counts: {} },
        { kind: "ABSENT_TODAY", label: "Absence", date: "2026-12-11", status: "SENT", recipients: 5, students: 6, noNumber: 1, counts: { total: 5, delivered: 5 } },
        { kind: "ABSENT_TODAY", label: "Absence", date: "2026-11-30", status: "SENT", recipients: 999, students: 999, noNumber: 50, counts: { total_recipients: 999, delivered: 999 } },
      ],
      [
        { at: "2026-12-12T10:00:00Z", counts: { total: 500, delivered: 400, read: 50, failed: 20 } },
        { at: "2026-11-28T10:00:00Z", counts: { total: 300, delivered: 300 } },
      ],
      "2026-12",
      ["ABSENT_TODAY", "LOW_ATTENDANCE"],
    );
    expect(sum.automatic).toEqual({ total: 115, delivered: 85, read: 10, awaiting: 15, failed: 15, runs: 3, students: 121 });
    expect(sum.midMarks).toEqual({ total: 500, delivered: 450, read: 50, awaiting: 30, failed: 20, campaigns: 1 });
    expect({ total: sum.total, delivered: sum.delivered, awaiting: sum.awaiting, failed: sum.failed, read: sum.read })
      .toEqual({ total: 615, delivered: 535, awaiting: 45, failed: 35, read: 60 });
    expect(sum.noNumber).toBe(6);
    expect(sum.byKind.map((k) => [k.kind, k.runs, k.total, k.noNumber])).toEqual([["ABSENT_TODAY", 2, 15, 4], ["LOW_ATTENDANCE", 1, 100, 2]]);
    expect(summarizeMonth([], [], "2026-12").total).toBe(0);
  });

  it("works out this month and last month", () => {
    expect(monthKeys("2026-12-15")).toEqual({ current: "2026-12", previous: "2026-11" });
    expect(monthKeys("2027-01-03")).toEqual({ current: "2027-01", previous: "2026-12" });
  });

  it("reads the parent-number gap from the latest Monthly Statement", () => {
    expect(latestStatementGap([
      { kind: "MONTHLY_STATEMENT", date: "2026-11-01", status: "SENT", recipients: 10, students: 12, noNumber: 2 },
      { kind: "MONTHLY_STATEMENT", date: "2026-12-01", status: "SENT", recipients: 10, students: 14, noNumber: 4 },
      { kind: "ABSENT_TODAY", date: "2026-12-05", status: "SENT", recipients: 1, students: 9, noNumber: 8 },
    ])).toEqual({ date: "2026-12-01", students: 14, noNumber: 4 });
    expect(latestStatementGap([])).toBeNull();
  });

  it("formats outcome count subtitles and percentages consistently", () => {
    expect(formatOutcomeSub(2958, 3503)).toBe("2,958 of 3,503 messages");
    expect(formatOutcomeSub(0, 0)).toBe("0 messages");
    expect(formatOutcomeSub(1, 1)).toBe("1 of 1 message");
    expect(formatMetricPct(0, 0)).toBe("-");
    expect(formatMetricPct(1, 1000)).toBe("<1%");
    expect(formatMetricPct(999, 1000)).toBe(">99%");
    expect(formatMetricPct(0, 10)).toBe("0%");
  });
});
