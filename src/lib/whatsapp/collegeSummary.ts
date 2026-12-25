/** Helpers for the Principal / VP / College Admin WhatsApp Notifications page (pure, tested). */

export interface WhatsappRunLike {
  date: string;
  status: string;
  recipients: number;
  students: number;
  kind?: string;
  label?: string;
  /** Students the alert was meant for whose record has no parent mobile number (nothing was sent to them). */
  noNumber?: number;
  counts?: Record<string, number> | null;
}

export interface WhatsappCampaignLike {
  at: string;
  counts: Record<string, number | undefined>;
}

/** Where every message stands: delivered (incl. read), still on the way, or failed. */
export interface Figures {
  total: number;
  delivered: number;
  read: number;
  awaiting: number;
  failed: number;
}

const ZERO: Figures = { total: 0, delivered: 0, read: 0, awaiting: 0, failed: 0 };
const add = (a: Figures, b: Figures): Figures => ({
  total: a.total + b.total, delivered: a.delivered + b.delivered, read: a.read + b.read,
  awaiting: a.awaiting + b.awaiting, failed: a.failed + b.failed,
});

/** Per-run message breakdown (delivered = delivered + read, awaiting = still in flight or queued). */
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

/** One HOD Mid marks report's messages, in the same groups as a run. */
export function campaignFigures(c: WhatsappCampaignLike): Figures {
  const total = c.counts.total ?? 0;
  const delivered = (c.counts.delivered ?? 0) + (c.counts.read ?? 0);
  const failed = c.counts.failed ?? 0;
  return { total, delivered, read: c.counts.read ?? 0, failed, awaiting: Math.max(0, total - delivered - failed) };
}

/** Rounded percentage label, "<1%" for a small non-zero share, or "-" when the denominator is zero. */
export function formatMetricPct(part: number, total: number): string {
  if (total <= 0) return "-";
  const pct = Math.round((part / total) * 100);
  if (pct === 0 && part > 0) return "<1%";
  if (pct === 100 && part < total) return ">99%";
  return `${pct}%`;
}

/** Uniform original-count subtitle shown beneath each delivery-status percentage. */
export function formatOutcomeSub(count: number, total: number): string {
  if (total <= 0) return "0 messages";
  const noun = total === 1 ? "message" : "messages";
  return `${count.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} ${noun}`;
}

/** "2026-12-15" -> this month "2026-12" and last month "2026-11". */
export function monthKeys(today: string): { current: string; previous: string } {
  const [y, m] = today.split("-").map(Number);
  const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { current: today.slice(0, 7), previous };
}

export interface KindSummary extends Figures {
  kind: string;
  label: string;
  runs: number;
  /** Students skipped by this message type because no parent number is on record (counted once per run). */
  noNumber: number;
}

export interface MonthSummary extends Figures {
  month: string;
  automatic: Figures & { runs: number; students: number };
  midMarks: Figures & { campaigns: number };
  byKind: KindSummary[];
  /** Alerts not sent because the student has no parent number - a student can be counted in several runs. */
  noNumber: number;
}

/**
 * One month ("YYYY-MM") of messages to parents: the automatic attendance alerts AND the HODs' Mid marks reports,
 * added up into delivered / awaiting / failed, plus a per-message-type breakdown in `kindOrder` (others after).
 */
export function summarizeMonth(
  runs: readonly WhatsappRunLike[],
  campaigns: readonly WhatsappCampaignLike[],
  month: string,
  kindOrder: readonly string[] = [],
): MonthSummary {
  const monthRuns = runs.filter((r) => r.date.startsWith(month));
  const monthCampaigns = campaigns.filter((c) => c.at.slice(0, 7) === month);
  const kinds = new Map<string, KindSummary>();
  let automatic = { ...ZERO, runs: 0, students: 0 };
  let noNumber = 0;
  for (const r of monthRuns) {
    const f = runFigures(r);
    const fig: Figures = { total: f.total, delivered: f.delivered, read: f.read, awaiting: f.awaiting, failed: f.failed };
    automatic = { ...add(automatic, fig), runs: automatic.runs + 1, students: automatic.students + r.students };
    noNumber += r.noNumber ?? 0;
    const key = r.kind ?? r.label ?? "OTHER";
    const k = kinds.get(key) ?? { ...ZERO, kind: key, label: r.label ?? key, runs: 0, noNumber: 0 };
    kinds.set(key, { ...k, ...add(k, fig), runs: k.runs + 1, noNumber: k.noNumber + (r.noNumber ?? 0) });
  }
  const midMarks = monthCampaigns.reduce((t, c) => ({ ...add(t, campaignFigures(c)), campaigns: t.campaigns + 1 }), { ...ZERO, campaigns: 0 });
  const rank = (k: string) => { const i = kindOrder.indexOf(k); return i === -1 ? kindOrder.length : i; };
  const byKind = [...kinds.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label));
  return { month, ...add(automatic, midMarks), automatic, midMarks, byKind, noNumber };
}

/**
 * The latest Monthly Statement run - it goes to every student with a class (within the College Admin's Send To), so
 * its "no number" count is the best measure of how many students have no parent mobile number on record.
 */
export function latestStatementGap(runs: readonly WhatsappRunLike[]): { date: string; students: number; noNumber: number } | null {
  const s = runs.filter((r) => r.kind === "MONTHLY_STATEMENT" && r.students > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
  return s ? { date: s.date, students: s.students, noNumber: s.noNumber ?? 0 } : null;
}
