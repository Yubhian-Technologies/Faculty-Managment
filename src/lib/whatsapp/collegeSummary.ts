/** Helpers for summarizing monthly College Admin WhatsApp report KPIs. */

export interface WhatsappRunLike {
  date: string;
  status: string;
  recipients: number;
  students: number;
  counts?: Record<string, number> | null;
}

export interface WhatsappCampaignLike {
  at: string;
  counts: { total?: number };
}

/** Per-run message breakdown (reached = delivered + read, awaiting = still in flight or queued). */
export function runFigures(r: Pick<WhatsappRunLike, "status" | "recipients" | "counts">) {
  const c = r.counts ?? {};
  const total = c.total_recipients ?? c.total ?? r.recipients;
  const delivered = (c.delivered ?? 0) + (c.read ?? 0);
  const rawFailed = c.failed ?? 0;
  // Runs aborted with status FAILED before per-message status polling should count all recipients as failed, not awaiting.
  const failed = r.status === "FAILED" && delivered === 0 && rawFailed === 0 ? total : rawFailed;
  const awaiting = Math.max(0, total - delivered - failed);
  return {
    total,
    sent: c.sent ?? 0,
    delivered,
    read: c.read ?? 0,
    awaiting,
    failed,
  };
}

/** Rounded percentage label for KPI cards, or "-" when denominator is zero. */
export function formatMetricPct(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : "-";
}

/** Uniform original-count subtitle shown beneath each delivery-status percentage KPI. */
export function formatOutcomeSub(count: number, total: number): string {
  if (total <= 0) return "0 messages";
  const noun = total === 1 ? "message" : "messages";
  return `${count.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} ${noun}`;
}

/** Aggregates this month's automatic attendance alert runs and HOD mid-marks campaigns. */
export function summarizeMonthReports(
  runs: readonly WhatsappRunLike[],
  campaigns: readonly WhatsappCampaignLike[],
  today: string,
) {
  const month = today.slice(0, 7);
  const thisMonthRuns = runs.filter((r) => r.date.startsWith(month));
  const auto = thisMonthRuns.reduce(
    (t, r) => {
      const f = runFigures(r);
      return {
        messages: t.messages + f.total,
        delivered: t.delivered + f.delivered,
        read: t.read + f.read,
        awaiting: t.awaiting + f.awaiting,
        failed: t.failed + f.failed,
        students: t.students + r.students,
      };
    },
    { messages: 0, delivered: 0, read: 0, awaiting: 0, failed: 0, students: 0 },
  );
  const monthCampaigns = campaigns.filter((c) => c.at.slice(0, 7) === month);
  const midMarksMessages = monthCampaigns.reduce((n, c) => n + (c.counts.total ?? 0), 0);
  return {
    ...auto,
    midMarksCampaigns: monthCampaigns.length,
    midMarksMessages,
  };
}
