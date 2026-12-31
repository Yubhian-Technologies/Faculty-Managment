import { bfSubjectRows, loadStudentBroughtForward, type BfRange, type BfRecord } from "./broughtForward";
import { readStudentTallyDetailed, tallyMode, tallyStartFor, type TallyDailyRow } from "./dayTally";
import { collectStudentDailyCounts } from "@/lib/dashboard/studentDashboard";
import type { Firestore } from "firebase-admin/firestore";
import type { StudentAttendanceSession } from "@/types";
import { indexSessions, isAttendedMark, tallyStudentBySubject, type HeldAttend } from "./counting";
import { calcPercent } from "./percentage";
import { categoryOfRank, type SubjectAttendanceCategory } from "./subjectCategory";

interface SubjectTally {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  held: number;
  attended: number;
}

export interface AttendanceHistoryRange {
  from?: string | null; // yyyy-mm-dd inclusive
  to?: string | null;
  year?: string | null; // yyyy
  month?: string | null; // 1-12, not necessarily zero-padded
}

export interface StudentAttendanceSubjectRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  /** Subject.shortCode ("CHE") when one is set; the callers display shortCode || subjectCode. */
  shortCode?: string;
  /** Theory / Labs / Non Teaching (subjectCategory.ts), from the Subject doc's type. */
  category?: SubjectAttendanceCategory;
  held: number;
  attend: number;
  percent: number;
}

export interface StudentAttendanceHistory {
  subjects: StudentAttendanceSubjectRow[];
  total: { held: number; attend: number; percent: number };
  daily?: TallyDailyRow[];
}

// Firestore caps an `in` filter at 30 values.
const MAX_DEPARTMENTS = 30;

/**
 * Every department a student's sessions can be filed under: the one they are in
 * now, their shared-first-year branch (secondaryDepartment), and every
 * department they were ever in (students/{id}/departmentHistory, written on
 * create and on every promotion). A session carries the SECTION's department at
 * the time it was marked, so filtering by only the current department silently
 * dropped a promoted student's earlier years.
 */
export async function studentDepartmentsForHistory(
  db: Firestore,
  collegeId: string,
  student: { id: string; department: string; secondaryDepartment?: string | null }
): Promise<string[]> {
  const out = new Set<string>();
  if (student.department) out.add(student.department);
  if (student.secondaryDepartment) out.add(student.secondaryDepartment);
  try {
    const hist = await db
      .collection("colleges").doc(collegeId)
      .collection("students").doc(student.id)
      .collection("departmentHistory")
      .get();
    for (const d of hist.docs) {
      const dept = (d.data() as { department?: string }).department;
      if (dept) out.add(dept);
    }
  } catch (err) {
    // History is a widening, never a requirement - the current departments
    // above still give the same result as before this lookup existed.
    console.error("[studentAttendance/history departmentHistory]", err);
  }
  return Array.from(out).slice(0, MAX_DEPARTMENTS);
}

// Cumulative per-subject Held/Attend/% for ONE student across a caller-chosen
// date range (or unbounded, "till now", when `range` is empty) - extracted out
// of api/college/student-attendance-history/route.ts (HOD/Principal/VP report)
// so api/college/student/me (a student's own self-view) can compute the exact
// same numbers without duplicating the scan/dedupe logic. Scans every SUBMITTED
// session filed under one of the student's departments, and counts only the
// ones that actually list this student in `entries` (see counting.ts - the one
// definition of held/attended every report shares).
export async function computeStudentAttendanceHistory(
  db: Firestore,
  collegeId: string,
  studentId: string,
  departments: string | string[] | (() => Promise<string[]>),
  range: AttendanceHistoryRange = {},
  /** `sessions`: the department scan of this range, already loaded by a caller that also needs the periods. */
  opts: { cacheMs?: number; joinedOn?: string; includeDaily?: boolean; prefetchedBf?: BfRecord[]; sessions?: StudentAttendanceSession[] } = {}
): Promise<StudentAttendanceHistory> {
  // Attendance counts only from the day the student joined (see joiningDate.ts); every
  // path below honours `range.from`, so clamping it here covers all of them.
  // Brought-forward totals (broughtForward.ts) are judged against the range as asked, before the joining-date clamp
  // (they already start from the joining date).
  const asked: BfRange = { ...range };
  if (opts.joinedOn && (!range.from || range.from < opts.joinedOn)) range = { ...range, from: opts.joinedOn };
  // The per-student daily tally (dayTally.ts) answers an explicit from/to range
  // with a handful of document reads instead of a department-wide scan. It is
  // trusted only from the backfilled date on; anything else, and any failure,
  // takes the scan below. `shadow` serves the scan and logs any disagreement.
  const mode = tallyMode();
  if (mode !== "off" && range.from && range.to && !range.year && !range.month) {
    try {
      const tallyFrom = await tallyStartFor(db, collegeId, range.from);
      if (tallyFrom) {
        const detailed = await readStudentTallyDetailed(db, collegeId, studentId, tallyFrom, range.to);
        const rows = detailed.rows;
        if (mode === "on") {
          const hist = await assemble(db, collegeId, rows.map((r) => ({ subjectId: r.subjectId, subjectName: r.subjectName, subjectCode: r.subjectCode, held: r.held, attended: r.attended })), await bfFor(db, collegeId, studentId, asked, opts.prefetchedBf), opts.cacheMs);
          return opts.includeDaily ? { ...hist, daily: detailed.byDate } : hist;
        }
        const live = await computeLiveHistory(db, collegeId, studentId, departments, range, opts, asked);
        const liveBySubject = new Map(live.subjects.map((s) => [s.subjectId, `${s.held}/${s.attend}`]));
        const tallyBySubject = new Map(rows.map((r) => [r.subjectId, `${r.held}/${r.attended}`]));
        const same = liveBySubject.size === tallyBySubject.size && [...liveBySubject].every(([k, v]) => tallyBySubject.get(k) === v);
        if (!same) console.warn("[tally-mismatch]", { collegeId, studentId, from: range.from, to: range.to, live: [...liveBySubject], tally: [...tallyBySubject] });
        return live;
      }
    } catch (err) {
      console.error("[studentAttendance/history tally]", err);
    }
  }
  return computeLiveHistory(db, collegeId, studentId, departments, range, opts, asked);
}

/** The student's brought-forward subject rows that a figure over `range` includes (see broughtForward.ts). */
async function bfFor(db: Firestore, collegeId: string, studentId: string, range: BfRange, prefetched?: BfRecord[]) {
  return bfSubjectRows(prefetched ?? (await loadStudentBroughtForward(db, collegeId, studentId)), range);
}

/**
 * One student's attendance over SEVERAL date windows, scanning the department's sessions once for the
 * widest range and tallying each window from that - the Mentoring Record's semester sheet needs three
 * cumulative windows (up to Mid I, Mid II and the end of the semester), which used to cost three full
 * department scans. A window is `{ from, to }` (inclusive) or null (-> null). Same counting as
 * computeStudentAttendanceHistory (joining date clamp, on-duty left out). When the per-student daily
 * tally is switched on, each window takes that cheaper route on its own as before.
 */
export async function computeStudentAttendanceWindows(
  db: Firestore,
  collegeId: string,
  studentId: string,
  departments: string | string[],
  windows: ({ from: string; to: string } | null)[],
  opts: { joinedOn?: string } = {}
): Promise<(StudentAttendanceHistory | null)[]> {
  const clamp = (w: { from: string; to: string }) => ({ from: opts.joinedOn && w.from < opts.joinedOn ? opts.joinedOn : w.from, to: w.to });
  const live = windows.filter((w): w is { from: string; to: string } => w !== null).map(clamp);
  if (live.length === 0) return windows.map(() => null);
  if (tallyMode() !== "off") {
    return Promise.all(windows.map((w) => (w ? computeStudentAttendanceHistory(db, collegeId, studentId, departments, w, opts) : Promise.resolve(null))));
  }

  const depts = (Array.isArray(departments) ? departments : [departments]).filter(Boolean).slice(0, MAX_DEPARTMENTS);
  if (depts.length === 0) return windows.map((w) => (w ? { subjects: [], total: { held: 0, attend: 0, percent: 0 } } : null));

  const sessions = await loadSessionsInRange(db, collegeId, depts, {
    from: live.reduce((m, w) => (w.from < m ? w.from : m), live[0].from),
    to: live.reduce((m, w) => (w.to > m ? w.to : m), live[0].to),
  });
  return Promise.all(windows.map(async (original) => {
    if (!original) return null;
    const w = clamp(original);
    const bf = await bfFor(db, collegeId, studentId, original);
    const inWindow = sessions.filter((r) => r.date >= w.from && r.date <= w.to);
    const tally = tallyStudentBySubject(indexSessions(inWindow), studentId);
    const names = new Map<string, { subjectName: string; subjectCode: string }>();
    for (const r of inWindow) {
      if (tally.has(r.subjectId) && !names.has(r.subjectId)) names.set(r.subjectId, { subjectName: r.subjectName, subjectCode: r.subjectCode });
    }
    return assemble(db, collegeId, Array.from(tally.entries()).map(([subjectId, v]) => ({
      subjectId,
      subjectName: names.get(subjectId)?.subjectName ?? "",
      subjectCode: names.get(subjectId)?.subjectCode ?? "",
      held: v.held,
      attended: v.attended,
    })), bf);
  }));
}

async function computeLiveHistory(
  db: Firestore,
  collegeId: string,
  studentId: string,
  departments: string | string[] | (() => Promise<string[]>),
  range: AttendanceHistoryRange,
  opts: { cacheMs?: number; includeDaily?: boolean; prefetchedBf?: BfRecord[]; sessions?: StudentAttendanceSession[] },
  asked: BfRange = range
): Promise<StudentAttendanceHistory> {
  const bf = await bfFor(db, collegeId, studentId, asked, opts.prefetchedBf);
  const rawDepts = typeof departments === "function" ? await departments() : departments;
  const depts = (Array.isArray(rawDepts) ? rawDepts : [rawDepts]).filter(Boolean).slice(0, MAX_DEPARTMENTS);
  if (depts.length === 0) return { subjects: [], total: { held: 0, attend: 0, percent: 0 }, ...(opts.includeDaily ? { daily: [] } : {}) };

  // A student's own view (api/college/student/me/*) is opened by every student, and each
  // open used to rescan the whole department. With `cacheMs` the department scan is turned
  // into per-student tallies ONCE and shared by every student of that department asking within
  // the window, so the cost is one scan per department per window, not one per open. Staff
  // reports leave `cacheMs` unset and always read live.
  if (opts.cacheMs && opts.cacheMs > 0) {
    const agg = await getDepartmentTallies(db, collegeId, depts, range, opts.cacheMs);
    const mine = agg.byStudent.get(studentId) ?? new Map<string, HeldAttend>();
    const hist = await assemble(
      db,
      collegeId,
      Array.from(mine.entries()).map(([subjectId, v]) => ({
        subjectId,
        subjectName: agg.names.get(subjectId)?.subjectName ?? "",
        subjectCode: agg.names.get(subjectId)?.subjectCode ?? "",
        held: v.held,
        attended: v.attended,
      })),
      bf,
      opts.cacheMs
    );
    if (!opts.includeDaily) return hist;
    const byDate = agg.byStudentDate.get(studentId);
    const daily = byDate
      ? Array.from(byDate.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, held: v.held, attended: v.attended }))
      : [];
    return { ...hist, daily };
  }

  const inRange = opts.sessions ?? await loadSessionsInRange(db, collegeId, depts, range);

  // Every submitted session is one period and counts for a student who is on
  // its roster. Collapsing to one session per subject per day made a 3-period
  // lab block count once.
  const tally = tallyStudentBySubject(indexSessions(inRange), studentId);
  const names = new Map<string, { subjectName: string; subjectCode: string }>();
  for (const r of inRange) {
    if (tally.has(r.subjectId) && !names.has(r.subjectId)) {
      names.set(r.subjectId, { subjectName: r.subjectName, subjectCode: r.subjectCode });
    }
  }
  const hist = await assemble(
    db,
    collegeId,
    Array.from(tally.entries()).map(([subjectId, v]) => ({
      subjectId,
      subjectName: names.get(subjectId)?.subjectName ?? "",
      subjectCode: names.get(subjectId)?.subjectCode ?? "",
      held: v.held,
      attended: v.attended,
    })),
    bf
  );
  return opts.includeDaily ? { ...hist, daily: collectStudentDailyCounts(inRange, studentId) } : hist;
}

// The department scan itself: every SUBMITTED session filed under `depts` inside the range.
export async function loadSessionsInRange(
  db: Firestore,
  collegeId: string,
  depts: string[],
  range: AttendanceHistoryRange
): Promise<StudentAttendanceSession[]> {
  const monthStr = range.month ? String(Number(range.month)).padStart(2, "0") : null;

  // Push the date range into the query (status+department+date index) instead
  // of reading the department's whole history and filtering in memory.
  let lower = range.from ?? null;
  let upper = range.to ?? null;
  if (range.year && /^\d{4}$/.test(range.year)) {
    const yLo = monthStr ? `${range.year}-${monthStr}-01` : `${range.year}-01-01`;
    const yHi = monthStr ? `${range.year}-${monthStr}-31` : `${range.year}-12-31`;
    lower = lower && lower > yLo ? lower : yLo;
    upper = upper && upper < yHi ? upper : yHi;
  }

  let query: FirebaseFirestore.Query = db
    .collection("colleges")
    .doc(collegeId)
    .collection("studentAttendance")
    .where("department", depts.length === 1 ? "==" : "in", depts.length === 1 ? depts[0] : depts)
    .where("status", "==", "SUBMITTED");
  if (lower) query = query.where("date", ">=", lower);
  if (upper) query = query.where("date", "<=", upper);
  const sessionsSnap = await query.get();

  return sessionsSnap.docs
    .map((d) => d.data() as StudentAttendanceSession)
    .filter((r) => {
      if (range.year && r.date.slice(0, 4) !== range.year) return false;
      if (monthStr && r.date.slice(5, 7) !== monthStr) return false;
      if (range.from && r.date < range.from) return false;
      if (range.to && r.date > range.to) return false;
      return true;
    });
}

interface DepartmentTallies {
  byStudent: Map<string, Map<string, HeldAttend>>;
  byStudentDate: Map<string, Map<string, HeldAttend>>;
  names: Map<string, { subjectName: string; subjectCode: string }>;
}

/** How long a department's tallies are shared between students' own views. */
export const STUDENT_SELF_VIEW_CACHE_MS = 3 * 60 * 1000;

const TALLY_CACHE_MAX = 40;
const tallyCache = new Map<string, { at: number; value: Promise<DepartmentTallies> }>();

/** Test hook and for callers that must see a write immediately. */
const SUBJECT_META_CACHE_MAX = 1000;
const subjectMetaCache = new Map<string, { at: number; meta: SubjectMeta | null }>();

export function clearDepartmentTallyCache(): void {
  tallyCache.clear();
  subjectMetaCache.clear();
}

// Same held/attended rule as tallyStudentBySubject (on the roster, ON_DUTY counted as attended), computed
// for every student in one pass over the department's sessions.
function getDepartmentTallies(
  db: Firestore,
  collegeId: string,
  depts: string[],
  range: AttendanceHistoryRange,
  ttlMs: number
): Promise<DepartmentTallies> {
  const key = [collegeId, [...depts].sort().join(","), range.from ?? "", range.to ?? "", range.year ?? "", range.month ?? ""].join("|");
  const now = Date.now();
  const hit = tallyCache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value;

  const value = loadSessionsInRange(db, collegeId, depts, range).then((sessions): DepartmentTallies => {
    const byStudent = new Map<string, Map<string, HeldAttend>>();
    const byStudentDate = new Map<string, Map<string, HeldAttend>>();
    const names = new Map<string, { subjectName: string; subjectCode: string }>();
    for (const r of sessions) {
      if (!names.has(r.subjectId)) names.set(r.subjectId, { subjectName: r.subjectName, subjectCode: r.subjectCode });
      const marks = new Map(r.entries.map((e) => [e.studentId, e.status] as const));
      for (const [id, mark] of marks) {
        let subjects = byStudent.get(id);
        if (!subjects) { subjects = new Map(); byStudent.set(id, subjects); }
        const cur = subjects.get(r.subjectId) ?? { held: 0, attended: 0 };
        cur.held += 1;
        if (isAttendedMark(mark)) cur.attended += 1;
        subjects.set(r.subjectId, cur);

        let dates = byStudentDate.get(id);
        if (!dates) { dates = new Map(); byStudentDate.set(id, dates); }
        const dCur = dates.get(r.date) ?? { held: 0, attended: 0 };
        dCur.held += 1;
        if (isAttendedMark(mark)) dCur.attended += 1;
        dates.set(r.date, dCur);
      }
    }
    return { byStudent, byStudentDate, names };
  });

  if (tallyCache.size >= TALLY_CACHE_MAX) {
    for (const [k, v] of tallyCache) if (now - v.at >= ttlMs) tallyCache.delete(k);
    if (tallyCache.size >= TALLY_CACHE_MAX) tallyCache.clear();
  }
  tallyCache.set(key, { at: now, value });
  // A failed scan must not be served again for the next few minutes.
  value.catch(() => { if (tallyCache.get(key)?.value === value) tallyCache.delete(key); });
  return value;
}

// Turns per-subject tallies (from the scan or the rollup - same shape) into the
// rows every caller gets: short codes joined, % computed, sorted, with a total.
async function assemble(
  db: Firestore,
  collegeId: string,
  tallies: SubjectTally[],
  bf: import("./broughtForward").BfRow[] = [],
  metaCacheMs?: number
): Promise<StudentAttendanceHistory> {
  // Brought-forward totals join their subject (matched rows) or stand as their own row (unmatched, by the file's name).
  if (bf.length) {
    const byId = new Map(tallies.map((t) => [t.subjectId, { ...t }]));
    for (const r of bf) {
      const cur = byId.get(r.key);
      if (cur) { cur.held += r.held; cur.attended += r.attended; }
      else byId.set(r.key, { subjectId: r.key, subjectName: r.name, subjectCode: r.code, held: r.held, attended: r.attended });
    }
    tallies = [...byId.values()];
  }
  const meta = await loadSubjectMeta(db, collegeId, tallies.map((t) => t.subjectId), metaCacheMs);

  const subjects: StudentAttendanceSubjectRow[] = tallies
    .map((t) => ({
      subjectId: t.subjectId,
      subjectName: t.subjectName,
      subjectCode: t.subjectCode,
      ...(meta.get(t.subjectId)?.shortCode ? { shortCode: meta.get(t.subjectId)!.shortCode } : {}),
      category: categoryOfRank(subjectRank(meta.get(t.subjectId), t.subjectName)),
      held: t.held,
      attend: t.attended,
      percent: calcPercent(t.attended, t.held) ?? 0,
    }))
    .sort((a, b) => subjectRank(meta.get(a.subjectId), a.subjectName) - subjectRank(meta.get(b.subjectId), b.subjectName)
      || a.subjectName.localeCompare(b.subjectName));

  const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
  const totalAttend = subjects.reduce((a, s) => a + s.attend, 0);

  return {
    subjects,
    total: { held: totalHeld, attend: totalAttend, percent: calcPercent(totalAttend, totalHeld) ?? 0 },
  };
}

interface SubjectMeta { shortCode?: string; type?: string; nonTeachingLoad?: boolean }

/** Subject order on every subject-wise attendance list: theory, then labs, then tutorials / projects, then the
 *  co-curricular ones (Counselling, Library, Sports ... - type Non-teaching or "Don't include in teaching load");
 *  A-Z inside each. A subject whose record is gone is placed by its name ("... Lab" with the labs). */
export function subjectRank(meta: SubjectMeta | undefined, name: string): number {
  if (meta?.nonTeachingLoad || meta?.type === "NON_TEACHING") return 3;
  const type = meta?.type ?? (/\blab(oratory)?\b/i.test(name) ? "PRACTICAL" : "THEORY");
  if (type === "THEORY") return 0;
  if (type === "PRACTICAL") return 1;
  return 2;
}

// Sessions only snapshot subjectName/subjectCode, so the mnemonic short code ("CHE") and the subject's type (for the
// order) are joined from the Subject doc at read time. A subject without one (or one that has since been deleted)
// simply has no entry - callers fall back to subjectCode.
async function loadSubjectMeta(db: Firestore, collegeId: string, subjectIds: string[], cacheMs = 0): Promise<Map<string, SubjectMeta>> {
  const out = new Map<string, SubjectMeta>();
  if (subjectIds.length === 0) return out;
  const now = Date.now();
  const missing: string[] = [];
  for (const id of subjectIds) {
    if (cacheMs > 0) {
      const hit = subjectMetaCache.get(`${collegeId}|${id}`);
      if (hit && now - hit.at < cacheMs) {
        if (hit.meta) out.set(id, hit.meta);
        continue;
      }
    }
    missing.push(id);
  }
  if (missing.length === 0) return out;
  try {
    const col = db.collection("colleges").doc(collegeId).collection("subjects");
    const snaps = await db.getAll(...missing.map((id) => col.doc(id)));
    if (cacheMs > 0 && subjectMetaCache.size >= SUBJECT_META_CACHE_MAX) subjectMetaCache.clear();
    const seen = new Set<string>();
    for (const s of snaps) {
      seen.add(s.id);
      if (!s.exists) {
        if (cacheMs > 0) subjectMetaCache.set(`${collegeId}|${s.id}`, { at: now, meta: null });
        continue;
      }
      const d = s.data() as { shortCode?: string; type?: string; isNonTeachingLoad?: boolean };
      const meta: SubjectMeta = { shortCode: d.shortCode?.trim() || undefined, type: d.type, nonTeachingLoad: d.isNonTeachingLoad === true };
      out.set(s.id, meta);
      if (cacheMs > 0) subjectMetaCache.set(`${collegeId}|${s.id}`, { at: now, meta });
    }
    if (cacheMs > 0) {
      for (const id of missing) {
        if (!seen.has(id)) subjectMetaCache.set(`${collegeId}|${id}`, { at: now, meta: null });
      }
    }
  } catch (err) {
    console.error("[studentAttendance/history subjects]", err);
  }
  return out;
}
