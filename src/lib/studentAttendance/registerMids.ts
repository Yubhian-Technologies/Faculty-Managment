// The dates of each Mid's register sheet ("Mid-wise"): the classes from the semester's start (Mid 1) or the day after
// the previous Mid's last exam day, up to this Mid's last exam day. Each Mid stands on its own (no class is on two
// sheets). Exam days come from the Exam Cell's Mid Timetable plan (midExamPlans.days, else its from / to).
// Pure; the route reads the plans and the Semester Dates.

export interface MidExamDays { midNumber: number; days?: string[]; from?: string | null; to?: string | null }
export interface MidRange {
  semester: number;
  midNumber: number;
  /** The sheet's dates. */
  from: string;
  to: string;
  /** The Mid's own exam days. */
  examFrom: string;
  examTo: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function examSpan(p: MidExamDays): { from: string; to: string } | null {
  const days = (p.days ?? []).filter((d) => DATE_RE.test(d)).sort();
  if (days.length > 0) return { from: days[0], to: days[days.length - 1] };
  if (p.from && p.to && DATE_RE.test(p.from) && DATE_RE.test(p.to)) return { from: p.from, to: p.to };
  return null;
}

/**
 * One semester's Mid sheets. `semesterStart` = its Semester Start (YYYY-MM-DD). A Mid with no exam days, or one that
 * would start after it ends (days entered out of order), is left out.
 */
export function midRanges(semester: number, semesterStart: string, plans: readonly MidExamDays[]): MidRange[] {
  const spans = plans
    .map((p) => ({ midNumber: p.midNumber, span: examSpan(p) }))
    .filter((p): p is { midNumber: number; span: { from: string; to: string } } => p.span !== null && Number.isInteger(p.midNumber) && p.midNumber > 0)
    .sort((a, b) => a.midNumber - b.midNumber);
  const out: MidRange[] = [];
  let next = semesterStart;
  for (const { midNumber, span } of spans) {
    if (out.some((r) => r.midNumber === midNumber)) continue;
    const from = next;
    if (from > span.to) continue;
    out.push({ semester, midNumber, from, to: span.to, examFrom: span.from, examTo: span.to });
    next = dayAfter(span.to);
  }
  return out;
}
