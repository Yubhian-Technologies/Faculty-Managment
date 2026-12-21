import { istDateKey } from "@/lib/attendance/istTime";
import { campaignFigures, runFigures, type WhatsappCampaignLike, type WhatsappRunLike } from "@/lib/whatsapp/collegeSummary";

// WhatsApp delivery figures for the status page: one row per (day, college, message type), built from the
// run / campaign documents only (their stored counts) - never from the per-student messages, so a date range
// costs one read per run, not one per message.

export const MAX_RANGE_DAYS = 62;
export const MID_REPORT_KIND = "MID_REPORT";

export interface WhatsappRow {
  date: string; collegeId: string; collegeName: string; kind: string; label: string;
  total: number; delivered: number; read: number; awaiting: number; failed: number; noNumber: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** A valid { from, to } (YYYY-MM-DD, from <= to, at most MAX_RANGE_DAYS days) or null. */
export function parseRange(from: string | null, to: string | null): { from: string; to: string } | null {
  if (!from || !to || !DAY.test(from) || !DAY.test(to)) return null;
  const a = dayMs(from), b = dayMs(to);
  if (Number.isNaN(a) || Number.isNaN(b) || a > b) return null;
  if ((b - a) / 86_400_000 + 1 > MAX_RANGE_DAYS) return null;
  return { from, to };
}

/** The ISO instants (UTC) bounding an IST date range, to compare against a campaign's `initiatedAt`. */
export function istRangeToIso(range: { from: string; to: string }): { start: string; end: string } {
  return {
    start: new Date(`${range.from}T00:00:00+05:30`).toISOString(),
    end: new Date(`${range.to}T23:59:59.999+05:30`).toISOString(),
  };
}

export function runRow(college: { id: string; name: string }, r: WhatsappRunLike & { kind?: string }, label: string): WhatsappRow {
  const f = runFigures(r);
  return {
    date: r.date, collegeId: college.id, collegeName: college.name, kind: r.kind ?? label, label,
    total: f.total, delivered: f.delivered, read: f.read, awaiting: f.awaiting, failed: f.failed, noNumber: r.noNumber ?? 0,
  };
}

export function campaignRow(college: { id: string; name: string }, c: WhatsappCampaignLike): WhatsappRow {
  const f = campaignFigures(c);
  return {
    date: istDateKey(new Date(c.at)), collegeId: college.id, collegeName: college.name, kind: MID_REPORT_KIND, label: "Mid Marks Report",
    total: f.total, delivered: f.delivered, read: f.read, awaiting: f.awaiting, failed: f.failed, noNumber: 0,
  };
}

export interface Totals { total: number; delivered: number; read: number; awaiting: number; failed: number; noNumber: number }
export const emptyTotals = (): Totals => ({ total: 0, delivered: 0, read: 0, awaiting: 0, failed: 0, noNumber: 0 });

export function sumRows(rows: readonly WhatsappRow[]): Totals {
  return rows.reduce((t, r) => ({
    total: t.total + r.total, delivered: t.delivered + r.delivered, read: t.read + r.read,
    awaiting: t.awaiting + r.awaiting, failed: t.failed + r.failed, noNumber: t.noNumber + r.noNumber,
  }), emptyTotals());
}

/** Rows grouped by `key`, each group summed; groups sorted by key. */
export function groupRows(rows: readonly WhatsappRow[], key: (r: WhatsappRow) => string): { key: string; totals: Totals }[] {
  const m = new Map<string, WhatsappRow[]>();
  for (const r of rows) { const k = key(r); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ key: k, totals: sumRows(v) }));
}
