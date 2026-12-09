import type { Firestore } from "firebase-admin/firestore";

// Attendance brought forward: a student's totals for a past period that has no day-by-day sessions in the app
// (e.g. VIT I Year 31/08/2026 - 18/11/2026, given as classes held / attended per subject in an Excel sheet).
//   colleges/{c}/attendanceBroughtForward/{studentId}__{from}__{to}
//     { studentId, sectionId, sectionName, department, year, from, to, rows: BfRow[], held, attended,
//       importId, importedAt, importedByName, source }
// Every cumulative attendance figure adds it when the figure's dates cover the WHOLE period (a semester, "till
// now", a range that includes it); a figure inside the period (one month, one day) can't split it and leaves it out.
// Day views never show it (it has no dates). Removing the documents takes it out everywhere.

export interface BfRow {
  /** The app subject it was matched to; null = no matching subject (kept under the file's own name). */
  subjectId: string | null;
  /** Key used in subject-wise figures: the subjectId, or "bf:<NAME>" for an unmatched subject. */
  key: string;
  name: string;
  code: string;
  held: number;
  attended: number;
}
export interface BfRecord {
  id: string; studentId: string; sectionId: string; sectionName: string; department: string; year: number | null;
  from: string; to: string; rows: BfRow[]; held: number; attended: number;
  importId: string; importedAt: string; importedByName: string; source: string;
}

export const bfCol = (db: Firestore, c: string) => db.collection("colleges").doc(c).collection("attendanceBroughtForward");
export const bfDocId = (studentId: string, from: string, to: string) => `${studentId}__${from}__${to}`;

export interface BfRange { from?: string | null; to?: string | null; year?: number | string | null; month?: number | string | null }

/** Does a figure over `range` include the whole brought-forward period? (A month view never does.) */
export function rangeCovers(range: BfRange, r: Pick<BfRecord, "from" | "to">): boolean {
  if (range.year && range.month) {
    const m = `${range.year}-${String(range.month).padStart(2, "0")}`;
    return r.from.slice(0, 7) === m && r.to.slice(0, 7) === m;
  }
  return (!range.from || range.from <= r.from) && (!range.to || range.to >= r.to);
}

/** Brought-forward rows (subject-wise) of the records `range` covers. */
export function bfSubjectRows(records: BfRecord[], range: BfRange): BfRow[] {
  const out = new Map<string, BfRow>();
  for (const rec of records) {
    if (!rangeCovers(range, rec)) continue;
    for (const row of rec.rows) {
      const cur = out.get(row.key);
      if (cur) { cur.held += row.held; cur.attended += row.attended; } else out.set(row.key, { ...row });
    }
  }
  return [...out.values()];
}

/** Brought-forward totals (all subjects) of the records `range` covers. */
export function bfTotal(records: BfRecord[], range: BfRange): { held: number; attended: number } {
  let held = 0, attended = 0;
  for (const rec of records) if (rangeCovers(range, rec)) { held += rec.held; attended += rec.attended; }
  return { held, attended };
}

// ---- reads (cached 60 s; the import clears the cache) ----

const byStudentCache = new Map<string, { at: number; v: Promise<BfRecord[]> }>();
const bySectionCache = new Map<string, { at: number; v: Promise<Map<string, BfRecord[]>> }>();
const TTL = 60_000;
export function clearBroughtForwardCache() { byStudentCache.clear(); bySectionCache.clear(); }

export function loadStudentBroughtForward(db: Firestore, c: string, studentId: string): Promise<BfRecord[]> {
  const k = `${c}|${studentId}`;
  const hit = byStudentCache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = bfCol(db, c).where("studentId", "==", studentId).get()
    .then((s) => s.docs.map((d) => ({ ...(d.data() as BfRecord), id: d.id })))
    .catch(() => [] as BfRecord[]);
  if (byStudentCache.size > 5000) byStudentCache.clear();
  byStudentCache.set(k, { at: Date.now(), v });
  return v;
}

/** Brought-forward records of a section's students, by studentId. */
export function loadSectionBroughtForward(db: Firestore, c: string, sectionId: string): Promise<Map<string, BfRecord[]>> {
  const k = `${c}|${sectionId}`;
  const hit = bySectionCache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = bfCol(db, c).where("sectionId", "==", sectionId).get()
    .then((s) => {
      const m = new Map<string, BfRecord[]>();
      for (const d of s.docs) { const r = { ...(d.data() as BfRecord), id: d.id }; m.set(r.studentId, [...(m.get(r.studentId) ?? []), r]); }
      return m;
    })
    .catch(() => new Map<string, BfRecord[]>());
  if (bySectionCache.size > 2000) bySectionCache.clear();
  bySectionCache.set(k, { at: Date.now(), v });
  return v;
}

/** A student-total figure (held / attended / pct) with the brought-forward totals `range` covers added in. */
export function withBfTotals<T extends { held: number; attended: number; pct: number | null }>(f: T, records: BfRecord[] | undefined, range: BfRange): T {
  if (!records?.length) return f;
  const b = bfTotal(records, range);
  if (!b.held) return f;
  const held = f.held + b.held, attended = f.attended + b.attended;
  return { ...f, held, attended, pct: held ? Math.round((attended / held) * 10000) / 100 : null };
}

/** Subject tallies (subjectId -> held / attended) with the brought-forward rows `range` covers merged in; an
 *  unmatched subject comes in under its "bf:<NAME>" key. */
export function mergeBfTallies(tallies: Map<string, { held: number; attended: number }>, records: BfRecord[] | undefined, range: BfRange): Map<string, { held: number; attended: number }> {
  if (!records?.length) return tallies;
  const rows = bfSubjectRows(records, range);
  if (!rows.length) return tallies;
  const out = new Map([...tallies].map(([k, v]) => [k, { ...v }]));
  for (const r of rows) { const cur = out.get(r.key); if (cur) { cur.held += r.held; cur.attended += r.attended; } else out.set(r.key, { held: r.held, attended: r.attended }); }
  return out;
}
