// The counselee attendance report's figures, worked out from the periods the server sends. Pure and browser-safe: every
// view (subjects, days, months) and every filter is computed here, so switching them needs no new request.

export interface PeriodRow {
  date: string; // YYYY-MM-DD
  periodNumber: number | null;
  subjectId: string;
  mark: "PRESENT" | "ABSENT" | "ON_DUTY";
  /** Counted as attended because of an approved permission (On Duty, or verified after the event). */
  permission: boolean;
}

export interface PermissionRow {
  id: string;
  title: string;
  category: string;
  /** The class days it covers inside the report's period, oldest first. */
  dates: string[];
  periods: string;
  approvedBy: string;
  revoked: boolean;
}

export interface Figures { held: number; attended: number; absent: number; permission: number; percent: number | null }

export const percentOf = (attended: number, held: number): number | null => (held > 0 ? Math.round((attended * 1000) / held) / 10 : null);
export const isMissed = (p: PeriodRow) => p.mark === "ABSENT";

export function figuresOf(periods: readonly PeriodRow[]): Figures {
  const held = periods.length;
  const absent = periods.filter(isMissed).length;
  return { held, absent, attended: held - absent, permission: periods.filter((p) => p.permission).length, percent: percentOf(held - absent, held) };
}

/** Inclusive date window; an empty bound is open. */
export const within = (date: string, from: string, to: string) => (!from || date >= from) && (!to || date <= to);

function groupBy<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r); else out.set(k, [r]);
  }
  return out;
}

/**
 * One row per subject, in the order given. `totals` are the official held / attended (they include attendance brought
 * forward, which has no daily marks); pass `narrowed` when a date filter is on, so figures come from the periods alone
 * and subjects with no class inside it are left out.
 */
export function subjectFigures<S extends { subjectId: string; held: number; attended: number }>(
  totals: readonly S[], periods: readonly PeriodRow[], narrowed: boolean
): (S & Figures)[] {
  const bySubject = groupBy(periods, (p) => p.subjectId);
  return totals.flatMap((s) => {
    const own = figuresOf(bySubject.get(s.subjectId) ?? []);
    if (narrowed) return own.held ? [{ ...s, ...own }] : [];
    return [{ ...s, absent: s.held - s.attended, permission: own.permission, percent: percentOf(s.attended, s.held) }];
  });
}

export function sumFigures(rows: readonly Figures[]): Figures {
  const sum = rows.reduce((a, r) => ({ held: a.held + r.held, attended: a.attended + r.attended, absent: a.absent + r.absent, permission: a.permission + r.permission }), { held: 0, attended: 0, absent: 0, permission: 0 });
  return { ...sum, percent: percentOf(sum.attended, sum.held) };
}

/** Newest day first, each day's periods in order. */
export function dayGroups(periods: readonly PeriodRow[]): { date: string; periods: PeriodRow[]; figures: Figures }[] {
  return [...groupBy(periods, (p) => p.date)].sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, list]) => ({ date, periods: [...list].sort((a, b) => (a.periodNumber ?? 99) - (b.periodNumber ?? 99)), figures: figuresOf(list) }));
}

/** Oldest month first ("YYYY-MM"), with the days missed entirely. */
export function monthFigures(periods: readonly PeriodRow[]): (Figures & { month: string; daysAbsent: number })[] {
  return [...groupBy(periods, (p) => p.date.slice(0, 7))].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, list]) => ({ month, ...figuresOf(list), daysAbsent: dayGroups(list).filter((d) => d.figures.attended === 0).length }));
}

export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/** The permissions touching the date window, each with only its days inside it. */
export const permissionsWithin = (rows: readonly PermissionRow[], from: string, to: string): PermissionRow[] =>
  rows.flatMap((r) => {
    const dates = r.dates.filter((d) => within(d, from, to));
    return dates.length ? [{ ...r, dates }] : [];
  });
