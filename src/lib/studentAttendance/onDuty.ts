import { FieldValue } from "firebase-admin/firestore";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { applyTallyDeltaInTx } from "./dayTally";
import { expireAttendanceHistory } from "./overviewHistory";
import type { StudentAttendanceEntry, StudentAttendanceSession } from "@/types";

// Expires the Students overview's cached history (overviewHistory.ts) once per date, right after a transaction that
// changed a counted mark commits - per commit, so a later failure in the same call cannot leave earlier commits unexpired.
function dateExpirer(collegeId: string): (date: string) => void {
  const done = new Set<string>();
  return (date) => { if (done.has(date)) return; done.add(date); expireAttendanceHistory(collegeId, [date]); };
}

// "On duty" coverage: students who are officially away for given periods of a
// given day. This module is deliberately ignorant of WHY - a permission, a
// college event, a sports meet - so any feature can mark students on duty by
// calling it with its own `sourceId`, and attendance never learns about any of
// them. The attendance routes only ever ask two questions of it:
//   1. when a period's roster is built: who is on duty? (one document read)
//   2. (for the module that owns a source) retro-apply / release it.
//
// Storage - ONE document per college per day, so building a roster costs a
// single read however many students are away:
//   colleges/{collegeId}/onDutyDays/{YYYY-MM-DD}
//     { date, byStudent: { [studentId]: { [sourceId]: "ALL" | number[] } } }
// A student is covered for a period if ANY of their sources covers it, so two
// overlapping approvals can't undo each other when one is withdrawn.
//
// A source whose id starts with "gatepass:" (an approved Day Scholar gate pass, written
// by lib/gatePassAttendance) is different in ONE way: it does not make the student ON_DUTY
// (that would leave the period out of their percentage). It LOCKS the entry ABSENT -
// counted as a missed class like any absence, but nobody can mark it present. It rides in
// this same document so every roster build, which already reads it, applies it for free.

export type OnDutyPeriods = "ALL" | number[];
export type OnDutyBySource = Record<string, OnDutyPeriods>;
export interface OnDutyDay { byStudent: Record<string, OnDutyBySource> }

export const onDutyDayRef = (db: Firestore, collegeId: string, date: string) =>
  db.collection("colleges").doc(collegeId).collection("onDutyDays").doc(date);

const GATE_PASS_PREFIX = "gatepass:";
export const gatePassSourceId = (passId: string) => `${GATE_PASS_PREFIX}${passId}`;
export const isGatePassSource = (sourceId: string) => sourceId.startsWith(GATE_PASS_PREFIX);

const PRESENT_PREFIX = "present:";
export const presentSourceId = (sourceId: string) => `${PRESENT_PREFIX}${sourceId}`;
export const isPresentSource = (sourceId: string) => sourceId.startsWith(PRESENT_PREFIX);

// ── pure ─────────────────────────────────────────────────────────────────────

const covers = (p: OnDutyPeriods, periodNumber: number | undefined) => p === "ALL" || (periodNumber != null && p.includes(periodNumber));

/** Does any source cover this period? A legacy session with no period number is covered only by an "ALL" source. */
export function coversPeriod(sources: OnDutyBySource | undefined, periodNumber: number | undefined): boolean {
  if (!sources) return false;
  return Object.values(sources).some((p) => covers(p, periodNumber));
}

/** What covers this period: an official duty (outranks everything), an approved Present cover, only a gate pass, or nothing. */
export function coverOf(sources: OnDutyBySource | undefined, periodNumber: number | undefined): "ON_DUTY" | "PRESENT" | "GATE_PASS" | null {
  if (!sources) return null;
  let present = false;
  let gate = false;
  for (const [id, p] of Object.entries(sources)) {
    if (!covers(p, periodNumber)) continue;
    if (isGatePassSource(id)) { gate = true; continue; }
    if (isPresentSource(id)) { present = true; continue; }
    return "ON_DUTY";
  }
  return present ? "PRESENT" : gate ? "GATE_PASS" : null;
}

/**
 * Overlays the coverage onto the entries of a period's roster. A covered student's
 * current mark is remembered in `previousStatus` (so a later withdrawal can put
 * it back): an official duty makes the entry ON_DUTY; a gate pass alone makes it a
 * locked ABSENT. Anyone no longer covered is NOT touched here (that is release's
 * job). Idempotent: running it twice gives the same entries.
 */
export function applyOnDutyToEntries(
  entries: StudentAttendanceEntry[], day: OnDutyDay | null | undefined, periodNumber: number | undefined
): StudentAttendanceEntry[] {
  if (!day) return entries;
  return entries.map((e) => {
    const cover = coverOf(day.byStudent[e.studentId], periodNumber);
    if (cover === "ON_DUTY") {
      if (e.status === "ON_DUTY") return e;
      // An official duty outranks a gate pass lock: the locked ABSENT becomes ON_DUTY, keeping what it held before the lock.
      const { locked, ...rest } = e;
      return { ...rest, status: "ON_DUTY", previousStatus: locked ? (e.previousStatus ?? null) : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null };
    }
    if (cover === "PRESENT") {
      if (isPresentFromCover(e)) return e; // already stamped: the mark held before is already remembered
      const { locked, ...rest } = e;
      // From On Duty (the permission's mid-state) or a gate pass lock, the mark held BEFORE it is carried over, never lost;
      // a plain Present / Absent is remembered as it is (a Present is stamped too, so the cover can be told apart and locked).
      const keepsEarlierMark = locked || e.status === "ON_DUTY";
      return { ...rest, status: "PRESENT", previousStatus: keepsEarlierMark ? (e.previousStatus ?? null) : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null };
    }
    if (cover === "GATE_PASS") {
      if (e.locked || e.status === "ON_DUTY") return e;
      return {
        ...e, status: "ABSENT", locked: "GATE_PASS",
        previousStatus: e.previousStatus !== undefined ? e.previousStatus : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null,
      };
    }
    return e;
  });
}

/**
 * The reverse for one entry whose coverage has ended: restore what it held
 * before. If it had never been marked, a submitted session can't be left with a
 * hole (that would silently count as absent in some places and be skipped in
 * others), so it becomes ABSENT - the conservative reading, since nobody marked
 * the student present. A draft goes back to unmarked.
 */
export function releaseEntry(e: StudentAttendanceEntry, sessionSubmitted: boolean): StudentAttendanceEntry {
  if (e.status !== "ON_DUTY" && !(e.status === "PRESENT" && e.previousStatus !== undefined)) return e;
  const { previousStatus, ...rest } = e;
  return { ...rest, status: previousStatus ?? (sessionSubmitted ? "ABSENT" : null) };
}

/**
 * A Present that a verified permission made (an approved "Present" cover): it remembers the mark held before it in
 * `previousStatus`, which an ordinary Present never has. Such an entry is the permission's, not a faculty member's.
 */
export const isPresentFromCover = (e: StudentAttendanceEntry): boolean => e.status === "PRESENT" && e.previousStatus !== undefined && !e.locked;

/**
 * Applies a client's mark changes to a session's entries. An ON_DUTY entry, a Present made by a verified permission, and
 * an ABSENT entry locked by a gate pass are LOCKED: neither a faculty member's save nor an Office correction can change
 * or clear them (a gate pass lock is only lifted when the pass is withdrawn before its first period starts; the other
 * two when the permission is revoked).
 * Untouched students keep their entry as is.
 */
export function mergeMarkUpdates(
  entries: StudentAttendanceEntry[], updates: ReadonlyMap<string, "PRESENT" | "ABSENT" | null>
): StudentAttendanceEntry[] {
  return entries.map((e) => (updates.has(e.studentId) && e.status !== "ON_DUTY" && !e.locked && !isPresentFromCover(e) ? { ...e, status: updates.get(e.studentId) ?? null } : e));
}

export const presentCountOf = (entries: readonly StudentAttendanceEntry[]) => entries.filter((e) => e.status === "PRESENT").length;

// ── one-document-per-day reads ───────────────────────────────────────────────

export async function loadOnDutyDay(db: Firestore, collegeId: string, date: string): Promise<OnDutyDay | null> {
  const snap = await onDutyDayRef(db, collegeId, date).get();
  return snap.exists ? { byStudent: (snap.data()?.byStudent ?? {}) as OnDutyDay["byStudent"] } : null;
}

/**
 * The first of `studentIds` already on duty (under any source) on one of `dates`, or null. One read per day.
 * With `periods`, only an overlap counts: a student on duty for period 1 can still be given period 5 the same day.
 */
export async function findOnDutyClash(
  db: Firestore, collegeId: string, dates: readonly string[], studentIds: readonly string[], periods: OnDutyPeriods = "ALL"
): Promise<{ studentId: string; date: string } | null> {
  const days = await db.getAll(...dates.map((d) => onDutyDayRef(db, collegeId, d)));
  for (const snap of days) {
    const by = (snap.data()?.byStudent ?? {}) as OnDutyDay["byStudent"];
    for (const studentId of studentIds) {
      // A gate pass is not an official duty: it never blocks a permission being raised for the same period.
      const sources = Object.entries(by[studentId] ?? {}).filter(([id]) => !isGatePassSource(id)).map(([, p]) => p);
      if (sources.some((p) => p === "ALL" || periods === "ALL" || periods.some((n) => p.includes(n)))) return { studentId, date: snap.id };
    }
  }
  return null;
}

// ── writes (a source's own coverage) ─────────────────────────────────────────

/** Records `studentIds` as on duty for `periods` on each of `dates`, under `sourceId`. Safe to repeat. */
export function addOnDutyInTx(
  tx: Transaction, db: Firestore, collegeId: string,
  cover: { sourceId: string; dates: readonly string[]; studentIds: readonly string[]; periods: OnDutyPeriods }
): void {
  for (const date of cover.dates) {
    const byStudent: Record<string, OnDutyBySource> = {};
    for (const id of cover.studentIds) byStudent[id] = { [cover.sourceId]: cover.periods };
    tx.set(onDutyDayRef(db, collegeId, date), { date, byStudent }, { merge: true });
  }
}

/**
 * Replaces one source's coverage with another's in a single write per day: `fromSourceId` is removed and `toSourceId` added for
 * `studentIds` on `dates` (other sources' coverage is untouched). Used when a verified permission turns On Duty into a Present
 * cover. Doing it as a remove AND an add wrote every day twice - twice the writes and twice the transaction size.
 */
export function swapOnDutyInTx(
  tx: Transaction, db: Firestore, collegeId: string,
  swap: { fromSourceId: string; toSourceId: string; dates: readonly string[]; periods: OnDutyPeriods; studentIds: readonly string[] }
): void {
  for (const date of swap.dates) {
    const byStudent: Record<string, Record<string, unknown>> = {};
    for (const id of swap.studentIds) byStudent[id] = { [swap.fromSourceId]: FieldValue.delete(), [swap.toSourceId]: swap.periods };
    tx.set(onDutyDayRef(db, collegeId, date), { date, byStudent }, { merge: true });
  }
}

/** Removes `sourceId`'s coverage of `studentIds` on `dates` (other sources' coverage is untouched). */
export function removeOnDutyInTx(
  tx: Transaction, db: Firestore, collegeId: string,
  cover: { sourceId: string; dates: readonly string[]; studentIds: readonly string[] }
): void {
  for (const date of cover.dates) {
    const byStudent: Record<string, Record<string, unknown>> = {};
    for (const id of cover.studentIds) byStudent[id] = { [cover.sourceId]: FieldValue.delete() };
    tx.set(onDutyDayRef(db, collegeId, date), { date, byStudent }, { merge: true });
  }
}

// ── sessions that already exist ──────────────────────────────────────────────

interface SessionTarget { department?: string; section: string; year: number; studentIds: readonly string[] }

/** Sessions on `date` for these sections that list any of the students - equality-only query, no composite index. */
async function sessionsFor(db: Firestore, collegeId: string, date: string, target: { section: string; year: number }) {
  const snap = await db.collection("colleges").doc(collegeId).collection("studentAttendance")
    .where("date", "==", date).where("sectionName", "==", target.section).where("year", "==", target.year).get();
  return snap.docs;
}

/**
 * Applies a source's coverage to sessions that were already created or even
 * submitted before it was approved (retro-apply). Each session is updated in its
 * own transaction, so one failure doesn't block the rest, and re-running it is a
 * no-op for sessions already updated. Returns how many entries changed.
 */
export async function applyOnDutyToExistingSessions(
  db: Firestore, collegeId: string,
  cover: { dates: readonly string[]; periods: OnDutyPeriods; students: readonly SessionTarget[] }
): Promise<number> {
  let changed = 0;
  const expireOnce = dateExpirer(collegeId);
  const bySection = new Map<string, SessionTarget>();
  for (const s of cover.students) bySection.set(`${s.section}|${s.year}`, s);
  for (const date of cover.dates) {
    const day = await loadOnDutyDay(db, collegeId, date);
    if (!day) continue;
    for (const target of bySection.values()) {
      for (const doc of await sessionsFor(db, collegeId, date, target)) {
        const n = await db.runTransaction(async (tx) => {
          const snap = await tx.get(doc.ref);
          if (!snap.exists) return 0;
          const s = snap.data() as StudentAttendanceSession;
          const entries = applyOnDutyToEntries(s.entries, day, s.periodNumber);
          const diff = entries.filter((e, i) => e !== s.entries[i]).length;
          if (diff === 0) return 0;
          tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
          applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
          return diff;
        });
        changed += n;
        if (n > 0) expireOnce(date);
      }
    }
  }
  return changed;
}

/**
 * Entries still stamped as locked by a gate pass for a period no pass / duty covers any more (the pass was withdrawn or
 * revoked after this session was opened). Returns the corrected entries, or null when nothing is stale. A released entry
 * goes back to the mark it held before the lock; never marked: unmarked in a draft, ABSENT in a submitted session (nobody
 * marked the student present). `studentId` limits it to one student.
 */
export function liftStaleGatePassLocks(
  entries: readonly StudentAttendanceEntry[], day: OnDutyDay | null | undefined, periodNumber: number | undefined, submitted: boolean, studentId?: string
): StudentAttendanceEntry[] | null {
  let changed = false;
  const out = entries.map((e) => {
    if (e.locked !== "GATE_PASS" || (studentId !== undefined && e.studentId !== studentId)) return e;
    if (coverOf(day?.byStudent[e.studentId], periodNumber) !== null) return e; // still held by a pass or an official duty
    changed = true;
    const { locked, previousStatus, ...rest } = e;
    void locked;
    return { ...rest, status: previousStatus ?? (submitted ? ("ABSENT" as const) : null) };
  });
  return changed ? out : null;
}

/**
 * Repairs the sessions in `sessions` (already read by the caller) that still carry a gate pass lock no pass covers any more,
 * saving each fix in its own transaction. Returns the sessions with the corrected entries. The on-duty day is read only
 * when a session actually carries a lock, so a normal day costs nothing extra.
 */
export async function healStaleGatePassLocks<T extends StudentAttendanceSession & { id: string }>(
  db: Firestore, collegeId: string, date: string, sessions: readonly T[]
): Promise<T[]> {
  const suspects = sessions.filter((s) => s.entries?.some((e) => e.locked === "GATE_PASS"));
  if (suspects.length === 0) return [...sessions];
  const day = await loadOnDutyDay(db, collegeId, date);
  const healed = new Map<string, T>();
  const expireOnce = dateExpirer(collegeId);
  for (const s of suspects) {
    if (!liftStaleGatePassLocks(s.entries, day, s.periodNumber, s.status === "SUBMITTED")) continue;
    const ref = db.collection("colleges").doc(collegeId).collection("studentAttendance").doc(s.id);
    const fixed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const cur = snap.data() as StudentAttendanceSession;
      const entries = liftStaleGatePassLocks(cur.entries, day, cur.periodNumber, cur.status === "SUBMITTED");
      if (!entries) return null;
      tx.update(ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
      applyTallyDeltaInTx(tx, db, collegeId, cur, { ...cur, entries });
      return { ...cur, entries, presentCount: presentCountOf(entries) };
    });
    if (fixed) { healed.set(s.id, { ...s, ...fixed, id: s.id } as T); expireOnce(date); }
  }
  return sessions.map((s) => healed.get(s.id) ?? s);
}

/**
 * After a gate pass gave back some periods part-way (withdrawn / revoked): a period whose session was already opened -
 * a continuous lab block is opened together, so its later periods exist before they start - still carries the lock in
 * its entries. Gives those back (the mark it held before the lock, else unmarked / absent if already submitted) unless
 * another source still covers the period. Reads one query per call and writes only the sessions that really change.
 */
export async function releaseGatePassFromSessions(
  db: Firestore, collegeId: string, freed: { passDate: string; studentId: string; year: number; section: string; periods: readonly number[] }
): Promise<number> {
  const day = await loadOnDutyDay(db, collegeId, freed.passDate);
  let changed = 0;
  const expireOnce = dateExpirer(collegeId);
  for (const doc of await sessionsFor(db, collegeId, freed.passDate, freed)) {
    const first = doc.data() as StudentAttendanceSession;
    if (!freed.periods.includes(first.periodNumber ?? -1)) continue;
    const n = await db.runTransaction(async (tx) => {
      const snap = await tx.get(doc.ref);
      if (!snap.exists) return 0;
      const s = snap.data() as StudentAttendanceSession;
      const entries = liftStaleGatePassLocks(s.entries, day, s.periodNumber, s.status === "SUBMITTED", freed.studentId);
      if (!entries) return 0;
      tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
      applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
      return 1;
    });
    changed += n;
    if (n > 0) expireOnce(freed.passDate);
  }
  return changed;
}

/**
 * After a source's coverage was withdrawn: puts entries back for any student who
 * is no longer covered for that period by ANY source. Returns entries changed.
 */
export async function releaseOnDutyFromSessions(
  db: Firestore, collegeId: string, cover: { dates: readonly string[]; students: readonly SessionTarget[] }
): Promise<number> {
  let changed = 0;
  const expireOnce = dateExpirer(collegeId);
  const bySection = new Map<string, SessionTarget>();
  for (const s of cover.students) bySection.set(`${s.section}|${s.year}`, s);
  for (const date of cover.dates) {
    const day = await loadOnDutyDay(db, collegeId, date);
    for (const target of bySection.values()) {
      const ids = new Set(target.studentIds);
      for (const doc of await sessionsFor(db, collegeId, date, target)) {
        const n = await db.runTransaction(async (tx) => {
          const snap = await tx.get(doc.ref);
          if (!snap.exists) return 0;
          const s = snap.data() as StudentAttendanceSession;
          let diff = 0;
          const entries = s.entries.map((e) => {
            // An entry made Present by a verified permission (an approved "Present" cover) is released the same way.
            const fromCover = isPresentFromCover(e);
            if (!ids.has(e.studentId) || (e.status !== "ON_DUTY" && !fromCover)) return e;
            const cover = coverOf(day?.byStudent[e.studentId], s.periodNumber);
            if (cover === "ON_DUTY" || (fromCover && cover === "PRESENT")) return e; // still covered by another official duty / Present cover
            diff += 1;
            // Only a gate pass still covers it: back to a locked ABSENT (it keeps what it held before any of this).
            if (cover === "GATE_PASS") return { ...e, status: "ABSENT" as const, locked: "GATE_PASS" as const };
            return releaseEntry(e, s.status === "SUBMITTED");
          });
          if (diff === 0) return 0;
          tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
          applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
          return diff;
        });
        changed += n;
        if (n > 0) expireOnce(date);
      }
    }
  }
  return changed;
}
