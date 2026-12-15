import { describe, expect, it } from "vitest";
import { formatMetricPct, formatOutcomeSub, runFigures, summarizeMonthReports } from "./collegeSummary";

describe("collegeSummary", () => {
  it("computes delivered, awaiting delivery, and failed from run counts", () => {
    const f = runFigures({
      status: "SENT",
      recipients: 3503,
      counts: { total_recipients: 3503, delivered: 2000, read: 958, failed: 150, pending: 395 },
    });
    expect(f).toEqual({
      total: 3503,
      sent: 0,
      delivered: 2958,
      read: 958,
      awaiting: 395,
      failed: 150,
    });
    expect(formatMetricPct(f.delivered, f.total)).toBe("84%");
    expect(formatMetricPct(f.awaiting, f.total)).toBe("11%");
    expect(formatMetricPct(f.failed, f.total)).toBe("4%");
  });

  it("treats FAILED runs without per-message counts as failed rather than awaiting delivery", () => {
    const f = runFigures({
      status: "FAILED",
      recipients: 42,
      counts: null,
    });
    expect(f.total).toBe(42);
    expect(f.failed).toBe(42);
    expect(f.awaiting).toBe(0);
    expect(f.delivered).toBe(0);
  });

  it("clamps awaiting to 0 if provider counts exceed total", () => {
    const f = runFigures({
      status: "SENT",
      recipients: 10,
      counts: { total_recipients: 10, delivered: 8, read: 2, failed: 1 },
    });
    expect(f.awaiting).toBe(0);
  });

  it("aggregates only the current month's runs and HOD mid-marks campaigns", () => {
    const sum = summarizeMonthReports(
      [
        {
          date: "2026-12-14",
          status: "SENT",
          recipients: 100,
          students: 102,
          counts: { total_recipients: 100, delivered: 70, read: 10, failed: 5, sent: 15 },
        },
        {
          date: "2026-12-10",
          status: "FAILED",
          recipients: 10,
          students: 10,
          counts: {},
        },
        {
          date: "2026-11-30",
          status: "SENT",
          recipients: 999,
          students: 999,
          counts: { total_recipients: 999, delivered: 999 },
        },
      ],
      [
        { at: "2026-12-12T10:00:00Z", counts: { total: 500 } },
        { at: "2026-12-05T10:00:00Z", counts: { total: 689 } },
        { at: "2026-11-28T10:00:00Z", counts: { total: 300 } },
      ],
      "2026-12-15",
    );

    expect(sum).toEqual({
      students: 112,
      messages: 110,
      delivered: 80,
      read: 10,
      awaiting: 15,
      failed: 15,
      midMarksCampaigns: 2,
      midMarksMessages: 1189,
    });
  });

  it("formats outcome count subtitles consistently", () => {
    expect(formatOutcomeSub(2958, 3503)).toBe("2,958 of 3,503 messages");
    expect(formatOutcomeSub(0, 0)).toBe("0 messages");
    expect(formatOutcomeSub(1, 1)).toBe("1 of 1 message");
    expect(formatMetricPct(0, 0)).toBe("-");
  });
});
