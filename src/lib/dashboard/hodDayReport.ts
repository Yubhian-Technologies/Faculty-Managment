// HOD Day Report - pure helpers (unit-tested in hodDayReport.test.ts). The day itself is the HOD dashboard's day
// (hodDashboardServer.loadDashDay); these turn it into the report's numbers and roll many days up into History.

import type { ClassCell } from "./hodDashboard";

export const MAX_HISTORY_DAYS = 31;
export const MAX_DAYS_BACK = 400;

/** The smallest slice of a day the roll-ups need (so the tests don't build whole days). */
export interface DayLike {
  date: string;
  classes: { cells: Record<string, ClassCell> };
  students: { pct: number | null; absentAllDay: number; sections: { counted: number; present: number }[] };
  onLeave: { name: string; halfDay: "FN" | "AN" | null; uncovered: number }[];
}
export interface AdjustmentRow { date: string; kind: "ADJUST" | "SWAP" | "LEAVE"; status: string; fromName: string; toName: string }
export interface PermissionRow { date: string; name: string; status: string }

const iso = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** Every date from..to (inclusive). */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** A Day Report date: a real date, not after today, not older than MAX_DAYS_BACK. Returns the problem, or null. */
export function dayError(date: string, today: string): string | null {
  if (!iso.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return "Select a date.";
  if (date > today) return "Select today or an earlier date.";
  if (date < addDays(today, -MAX_DAYS_BACK)) return `Select a date within the last ${MAX_DAYS_BACK} days.`;
  return null;
}

/** A History range: from <= to <= today, at most MAX_HISTORY_DAYS days, not older than MAX_DAYS_BACK. */
export function rangeError(from: string, to: string, today: string): string | null {
  const e = dayError(from, today) ?? dayError(to, today);
  if (e) return e;
  if (from > to) return "The From date must be on or before the To date.";
  if (datesBetween(from, to).length > MAX_HISTORY_DAYS) return `Select at most ${MAX_HISTORY_DAYS} days.`;
  return null;
}

/** A day's headline numbers: classes due / posted / not posted, late and offline marks, classes covered. */
export function dayCounts(day: Pick<DayLike, "classes">) {
  const cells = Object.values(day.classes.cells);
  const due = cells.filter((c) => c.status === "POSTED" || c.status === "OVERDUE").length;
  const posted = cells.filter((c) => c.status === "POSTED").length;
  return {
    due, posted, notPosted: due - posted,
    late: cells.filter((c) => c.flags?.late).length,
    offline: cells.filter((c) => c.flags?.offline).length,
    edited: cells.filter((c) => c.flags?.edited).length,
    covered: cells.filter((c) => c.covered).length,
    noClassWork: cells.filter((c) => c.status === "POSTED" && !c.classWork?.trim()).length,
  };
}

export interface HistoryDay {
  date: string; classDay: boolean; due: number; posted: number; notPosted: number; pct: number | null; absentAllDay: number;
  onLeave: number; coverMissing: number; adjustments: number; permissions: number; late: number; offline: number;
}
export interface HistoryFaculty { name: string; due: number; posted: number; notPosted: number; late: number; offline: number; leaveDays: number; permissions: number; gave: number; took: number }

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * History: one row per day, one per faculty member, and the range's totals. A faculty member's classes are the ones
 * the timetable gave them that day (adjustments and leave cover included - the cell's faculty is who taught it);
 * a half-day leave counts 0.5. Adjustments count for both people (gave / took); only in-force ones (accepted / approved).
 */
export function rollUpHistory(days: DayLike[], adjustments: AdjustmentRow[], permissions: PermissionRow[]) {
  const live = (s: string) => s === "ACCEPTED" || s === "APPROVED";
  const rows: HistoryDay[] = days.map((d) => {
    const c = dayCounts(d);
    return {
      date: d.date, classDay: Object.keys(d.classes.cells).length > 0, due: c.due, posted: c.posted, notPosted: c.notPosted,
      pct: d.students.pct, absentAllDay: d.students.absentAllDay, onLeave: d.onLeave.length,
      coverMissing: d.onLeave.reduce((n, l) => n + l.uncovered, 0),
      adjustments: adjustments.filter((a) => a.date === d.date && live(a.status)).length,
      permissions: permissions.filter((p) => p.date === d.date && live(p.status)).length,
      late: c.late, offline: c.offline,
    };
  });
  const fac = new Map<string, HistoryFaculty>();
  const f = (name: string) => { if (!fac.has(name)) fac.set(name, { name, due: 0, posted: 0, notPosted: 0, late: 0, offline: 0, leaveDays: 0, permissions: 0, gave: 0, took: 0 }); return fac.get(name)!; };
  for (const d of days) {
    for (const c of Object.values(d.classes.cells)) {
      if (!c.faculty || (c.status !== "POSTED" && c.status !== "OVERDUE")) continue;
      const x = f(c.faculty);
      x.due += 1;
      if (c.status === "POSTED") x.posted += 1; else x.notPosted += 1;
      if (c.flags?.late) x.late += 1;
      if (c.flags?.offline) x.offline += 1;
    }
    for (const l of d.onLeave) f(l.name).leaveDays += l.halfDay ? 0.5 : 1;
  }
  for (const a of adjustments) if (live(a.status)) { if (a.fromName) f(a.fromName).gave += 1; if (a.toName) f(a.toName).took += 1; }
  for (const p of permissions) if (live(p.status)) f(p.name).permissions += 1;

  const counted = days.reduce((n, d) => n + d.students.sections.reduce((m, s) => m + s.counted, 0), 0);
  const present = days.reduce((n, d) => n + d.students.sections.reduce((m, s) => m + s.present, 0), 0);
  const totals = {
    classDays: rows.filter((r) => r.classDay).length,
    due: rows.reduce((n, r) => n + r.due, 0), posted: rows.reduce((n, r) => n + r.posted, 0), notPosted: rows.reduce((n, r) => n + r.notPosted, 0),
    pct: counted ? r1((present / counted) * 100) : null,
    leaveDays: [...fac.values()].reduce((n, x) => n + x.leaveDays, 0),
    adjustments: rows.reduce((n, r) => n + r.adjustments, 0), coverMissing: rows.reduce((n, r) => n + r.coverMissing, 0),
    late: rows.reduce((n, r) => n + r.late, 0), offline: rows.reduce((n, r) => n + r.offline, 0),
  };
  const faculty = [...fac.values()].sort((a, b) => b.notPosted - a.notPosted || a.name.localeCompare(b.name));
  return { days: rows, faculty, totals };
}
