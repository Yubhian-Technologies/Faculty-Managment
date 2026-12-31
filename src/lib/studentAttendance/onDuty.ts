import { FieldValue } from "firebase-admin/firestore";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { applyTallyDeltaInTx } from "./dayTally";
import { PROGRAMME_ATTENDANCE } from "@/lib/programmes/rules";
import { expireAttendanceHistory } from "./overviewHistory";
import { mapLimit } from "@/lib/firestore/sharedReads";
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
//
// A Functional Unit's "Unit Permission" (lib/functionalUnits/unitWork.ts) rides the same way: "unit:{workId}" locks
// the entry ABSENT (`locked: "UNIT"`) until the unit takes attendance; the unit's Present turns the source into
// "unitp:{workId}", a locked PRESENT - so the class period counts as attended only once the unit says so. The unit's
// name is kept beside the coverage in `labels` (shown as "Unit Permission (<unit>)").
//
// A registered college-event student (lib/cells) rides it the same way: "event:{eventId}" locks the entry ABSENT
// (`locked: "EVENT"`) from registration until the event's coordinators take attendance; their Present / Late turns it into
// "eventp:{eventId}", a locked PRESENT counted as attended. Only the periods that overlap the event time are covered.
// The event's title is kept in `labels` (shown as "Event Permission (<title>)").

export type OnDutyPeriods = "ALL" | number[];
export type OnDutyBySource = Record<string, OnDutyPeriods>;
export interface OnDutyDay { byStudent: Record<string, OnDutyBySource>; labels?: Record<string, string> }

export const onDutyDayRef = (db: Firestore, collegeId: string, date: string) =>
  db.collection("colleges").doc(collegeId).collection("onDutyDays").doc(date);

const GATE_PASS_PREFIX = "gatepass:";
export const gatePassSourceId = (passId: string) => `${GATE_PASS_PREFIX}${passId}`;
export const isGatePassSource = (sourceId: string) => sourceId.startsWith(GATE_PASS_PREFIX);

const UNIT_PREFIX = "unit:";
const UNIT_PRESENT_PREFIX = "unitp:";
/** A Unit Permission's coverage: absent until the unit marks the student Present (then `present` = true). */
export const unitSourceId = (workId: string, present: boolean) => `${present ? UNIT_PRESENT_PREFIX : UNIT_PREFIX}${workId}`;
export const isUnitSource = (sourceId: string) => sourceId.startsWith(UNIT_PREFIX) || sourceId.startsWith(UNIT_PRESENT_PREFIX);
const EVENT_PREFIX = "event:";
const EVENT_PRESENT_PREFIX = "eventp:";
/** A registered event student's coverage: absent until the event's attendance marks them Present / Late (then `present` = true). */
export const eventSourceId = (eventId: string, present: boolean) => `${present ? EVENT_PRESENT_PREFIX : EVENT_PREFIX}${eventId}`;
export const isEventSource = (sourceId: string) => sourceId.startsWith(EVENT_PREFIX) || sourceId.startsWith(EVENT_PRESENT_PREFIX);
/** A source that only LOCKS a mark (gate pass, unit permission, event permission) - not an official On Duty reason. */
export const isLockSource = (sourceId: string) => isGatePassSource(sourceId) || isUnitSource(sourceId) || isEventSource(sourceId);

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

export type Cover = "ON_DUTY" | "PRESENT" | "UNIT_PRESENT" | "EVENT_PRESENT" | "UNIT" | "EVENT" | "GATE_PASS";

/** Which lock a cover leaves on the entry (and whether it is the Present half), or null when it is not a Unit / Event permission. */
export function lockOfCover(c: Cover | null): { kind: "UNIT" | "EVENT"; present: boolean } | null {
  return c === "UNIT" ? { kind: "UNIT", present: false } : c === "UNIT_PRESENT" ? { kind: "UNIT", present: true } : c === "EVENT" ? { kind: "EVENT", present: false } : c === "EVENT_PRESENT" ? { kind: "EVENT", present: true } : null;
}

/**
 * What covers this period, strongest first: an official duty, an approved Present cover, the unit's Present, a Unit
 * Permission not marked present yet, a gate pass - or nothing.
 */
export function coverOf(sources: OnDutyBySource | undefined, periodNumber: number | undefined): Cover | null {
  if (!sources) return null;
  let present = false;
  let unitPresent = false;
  let eventPresent = false;
  let unit = false;
  let event = false;
  let gate = false;
  for (const [id, p] of Object.entries(sources)) {
    if (!covers(p, periodNumber)) continue;
    if (isGatePassSource(id)) { gate = true; continue; }
    if (id.startsWith(UNIT_PRESENT_PREFIX)) { unitPresent = true; continue; }
    if (id.startsWith(UNIT_PREFIX)) { unit = true; continue; }
    if (id.startsWith(EVENT_PRESENT_PREFIX)) { eventPresent = true; continue; }
    if (id.startsWith(EVENT_PREFIX)) { event = true; continue; }
    if (isPresentSource(id)) { present = true; continue; }
    return "ON_DUTY";
  }
  return present ? "PRESENT" : unitPresent ? "UNIT_PRESENT" : eventPresent ? "EVENT_PRESENT" : unit ? "UNIT" : event ? "EVENT" : gate ? "GATE_PASS" : null;
}

/** Key (in the day's `labels`) of the HH:MM a student with an approved gate pass leaves, so the period they leave DURING can say so. */
export const gateLeaveKey = (studentId: string) => `gl:${studentId}`;

/** "15:05" -> "3:05 PM"; anything that is not HH:MM gives null. */
export function formatLeaveTime(hhmm: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** The leaving time stored with the gate pass covering this period ("11:30 AM"), if one does. */
export function gatePassLabelOf(day: OnDutyDay | null | undefined, studentId: string, periodNumber: number | undefined): string | undefined {
  const sources = day?.byStudent[studentId];
  if (!sources) return undefined;
  for (const [id, p] of Object.entries(sources)) if (isGatePassSource(id) && covers(p, periodNumber)) return day?.labels?.[id.slice(GATE_PASS_PREFIX.length)];
  return undefined;
}

/** The unit's name for the Unit Permission covering this period (shown beside the lock), if one does. */
export function unitLabelOf(day: OnDutyDay | null | undefined, studentId: string, periodNumber: number | undefined): string | undefined {
  const sources = day?.byStudent[studentId];
  if (!sources) return undefined;
  for (const [id, p] of Object.entries(sources)) if ((isUnitSource(id) || isEventSource(id)) && covers(p, periodNumber)) return day?.labels?.[id.slice(id.indexOf(":") + 1)];
  return undefined;
}

// What the entry held before any lock / cover (kept so a release can put it back).
const before = (e: StudentAttendanceEntry): "PRESENT" | "ABSENT" | null =>
  e.previousStatus !== undefined ? e.previousStatus : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null;

/** The entry as a Unit Permission holds it: ABSENT until the unit marks Present, then PRESENT - locked either way. */
function unitLocked(e: StudentAttendanceEntry, present: boolean, label: string | undefined, kind: "UNIT" | "EVENT" = "UNIT"): StudentAttendanceEntry {
  const status = present ? "PRESENT" : "ABSENT";
  if (e.locked === kind && e.status === status && e.lockLabel === label) return e;
  const { lockLabel, ...rest } = e;
  void lockLabel;
  return { ...rest, status, locked: kind, previousStatus: e.locked ? (e.previousStatus ?? null) : before(e), ...(label ? { lockLabel: label } : {}) };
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
      const { locked, lockLabel, ...rest } = e;
      void lockLabel;
      return { ...rest, status: "ON_DUTY", previousStatus: locked ? (e.previousStatus ?? null) : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null };
    }
    if (cover === "PRESENT") {
      if (isPresentFromCover(e)) return e; // already stamped: the mark held before is already remembered
      const { locked, lockLabel, ...rest } = e;
      void lockLabel;
      // From On Duty (the permission's mid-state) or a gate pass lock, the mark held BEFORE it is carried over, never lost;
      // a plain Present / Absent is remembered as it is (a Present is stamped too, so the cover can be told apart and locked).
      const keepsEarlierMark = locked || e.status === "ON_DUTY";
      return { ...rest, status: "PRESENT", previousStatus: keepsEarlierMark ? (e.previousStatus ?? null) : e.status === "PRESENT" || e.status === "ABSENT" ? e.status : null };
    }
    const lock = lockOfCover(cover);
    if (lock) {
      if (e.status === "ON_DUTY") return e;
      return unitLocked(e, lock.present, unitLabelOf(day, e.studentId, periodNumber), lock.kind);
    }
    if (cover === "GATE_PASS") {
      if (e.locked || e.status === "ON_DUTY") return e;
      const leaves = gatePassLabelOf(day, e.studentId, periodNumber);
      return {
        ...e, status: "ABSENT", locked: "GATE_PASS", ...(leaves ? { lockLabel: leaves } : {}),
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
  if (!snap.exists) return null;
  const labels = snap.data()?.labels as OnDutyDay["labels"] | undefined;
  return { byStudent: (snap.data()?.byStudent ?? {}) as OnDutyDay["byStudent"], ...(labels ? { labels } : {}) };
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
      // A unit permission only locks the mark too.
      const sources = Object.entries(by[studentId] ?? {}).filter(([id]) => !isLockSource(id)).map(([, p]) => p);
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
 * Honors and Minor sessions of a date. They live in their own collection, gather students of many sections (so they carry
 * no section or year to filter on) and are not part of the attendance tally. One equality query per date.
 */
async function programmeSessionsFor(db: Firestore, collegeId: string, date: string) {
  return (await db.collection("colleges").doc(collegeId).collection(PROGRAMME_ATTENDANCE).where("date", "==", date).get()).docs;
}

/** Every existing session of a date that may list these students; `tallied` says whether a change moves the tally. */
async function existingSessions(db: Firestore, collegeId: string, date: string, targets: readonly SessionTarget[]) {
  const [sections, programmes] = await Promise.all([
    Promise.all(targets.map((target) => sessionsFor(db, collegeId, date, target))),
    programmeSessionsFor(db, collegeId, date),
  ]);
  return [...sections.flat().map((doc) => ({ doc, tallied: true })), ...programmes.map((doc) => ({ doc, tallied: false }))];
}

// A large group spans many sections and days. This many are read / written at once, so the request that approved it
// finishes in time.
const PARALLEL = 8;

/**
 * Rewrites the existing sessions of `dates` that list any of the targets' students, each in its own transaction.
 * Sections run side by side; one section's sessions stay in order, because they share the same students' tally documents.
 * A failure in one section does not stop the others, and is thrown once all have finished (so nothing is still being
 * written when the caller records the failure). `rewrite` returns the same entry objects where nothing changes.
 */
async function rewriteSessions(
  db: Firestore, collegeId: string, dates: readonly string[], targets: readonly SessionTarget[],
  rewrite: (s: StudentAttendanceSession, day: OnDutyDay | null, ids: ReadonlySet<string>) => StudentAttendanceEntry[],
  { needsDay }: { needsDay: boolean }
): Promise<number> {
  const bySection = new Map<string, SessionTarget>();
  for (const t of targets) bySection.set(`${t.section}|${t.year}`, t);
  // A Honors / Minor session mixes sections, so the students concerned are those of every target together.
  const ids = new Set([...bySection.values()].flatMap((t) => [...t.studentIds]));
  type Job = { date: string; day: OnDutyDay | null; ref: FirebaseFirestore.DocumentReference; tallied: boolean };
  const chains = new Map<string, Job[]>();
  await mapLimit(dates, PARALLEL, async (date) => {
    const day = await loadOnDutyDay(db, collegeId, date);
    if (!day && needsDay) return;
    for (const { doc, tallied } of await existingSessions(db, collegeId, date, [...bySection.values()])) {
      const s = doc.data() as StudentAttendanceSession;
      if (!s.entries?.some((e) => ids.has(e.studentId))) continue; // none of these students is on it: no transaction
      const key = tallied ? `${s.sectionName}|${s.year}` : "programme";
      const jobs = chains.get(key) ?? [];
      jobs.push({ date, day, ref: doc.ref, tallied });
      chains.set(key, jobs);
    }
  });

  let changed = 0;
  const failures: unknown[] = [];
  const expireOnce = dateExpirer(collegeId);
  await mapLimit([...chains.values()], PARALLEL, async (jobs) => {
    try {
      for (const { date, day, ref, tallied } of jobs) {
        const n = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return 0;
          const s = snap.data() as StudentAttendanceSession;
          const entries = rewrite(s, day, ids);
          const diff = entries.filter((e, i) => e !== s.entries[i]).length;
          if (diff === 0) return 0;
          tx.update(ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
          if (tallied) applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
          return diff;
        });
        changed += n;
        if (n > 0) expireOnce(date);
      }
    } catch (err) {
      failures.push(err);
    }
  });
  if (failures.length > 0) throw failures[0];
  return changed;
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
  return rewriteSessions(db, collegeId, cover.dates, cover.students,
    (s, day) => applyOnDutyToEntries(s.entries, day, s.periodNumber), { needsDay: true });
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
    if (!e.locked || (studentId !== undefined && e.studentId !== studentId)) return e;
    if (coverOf(day?.byStudent[e.studentId], periodNumber) !== null) return e; // still held by a pass, a unit or an official duty
    changed = true;
    const { locked, previousStatus, lockLabel, ...rest } = e;
    void locked; void lockLabel;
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
  const suspects = sessions.filter((s) => s.entries?.some((e) => !!e.locked));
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
 * After a gate pass was approved: a period whose session already exists (a continuous lab block is opened, and may be
 * submitted, from its first period) would keep the student's earlier mark - Present for a class they are leaving. Applies
 * the day's coverage to that student's entry there, remembering the mark so a withdrawal in time puts it back. One query
 * for the pass's own periods; writes only the sessions that change.
 */
export async function lockGatePassInSessions(
  db: Firestore, collegeId: string, locked: { passDate: string; studentId: string; year: number; section: string; periods: readonly number[] }
): Promise<number> {
  const found = await db.collection("colleges").doc(collegeId).collection("studentAttendance")
    .where("date", "==", locked.passDate).where("sectionName", "==", locked.section).where("year", "==", locked.year)
    .where("periodNumber", "in", [...locked.periods]).get();
  const targets = found.docs.filter((d) => (d.data() as StudentAttendanceSession).entries?.some((e) => e.studentId === locked.studentId));
  if (targets.length === 0) return 0;
  let changed = 0;
  const expireOnce = dateExpirer(collegeId);
  for (const doc of targets) {
    const n = await db.runTransaction(async (tx) => {
      // The day is read in the same transaction: the pass may be withdrawn while this runs.
      const [snap, daySnap] = await Promise.all([tx.get(doc.ref), tx.get(onDutyDayRef(db, collegeId, locked.passDate))]);
      if (!snap.exists || !daySnap.exists) return 0;
      const s = snap.data() as StudentAttendanceSession;
      const day = daySnap.data() as OnDutyDay;
      const entries = s.entries.map((e) => (e.studentId === locked.studentId ? applyOnDutyToEntries([e], { ...day, byStudent: day.byStudent ?? {} }, s.periodNumber)[0] : e));
      if (entries.every((e, i) => e === s.entries[i])) return 0;
      tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
      applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
      return 1;
    });
    changed += n;
    if (n > 0) expireOnce(locked.passDate);
  }
  return changed;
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
  return rewriteSessions(db, collegeId, cover.dates, cover.students, (s, day, ids) => s.entries.map((e) => {
    // An entry made Present by a verified permission (an approved "Present" cover) is released the same way.
    const fromCover = isPresentFromCover(e);
    if (!ids.has(e.studentId) || (e.status !== "ON_DUTY" && !fromCover)) return e;
    const held = coverOf(day?.byStudent[e.studentId], s.periodNumber);
    if (held === "ON_DUTY" || (fromCover && held === "PRESENT")) return e; // still covered by another official duty / Present cover
    // Only a gate pass still covers it: back to a locked ABSENT (it keeps what it held before any of this).
    if (held === "GATE_PASS") { const leaves = gatePassLabelOf(day, e.studentId, s.periodNumber); return { ...e, status: "ABSENT" as const, locked: "GATE_PASS" as const, ...(leaves ? { lockLabel: leaves } : {}) }; }
    const lock = lockOfCover(held);
    if (lock) return unitLocked({ ...e, status: e.previousStatus ?? null }, lock.present, unitLabelOf(day, e.studentId, s.periodNumber), lock.kind);
    return releaseEntry(e, s.status === "SUBMITTED");
  }), { needsDay: false });
}

/**
 * A Unit Permission or an Event Permission (registered student) given, marked or cancelled after some of its class periods were opened: re-applies the day's
 * coverage to those sessions (only entries of `studentIds`), and gives back the ones no longer covered. Each session in
 * its own transaction with the attendance tally; returns the sessions changed.
 */
export async function syncUnitLocksInSessions(
  db: Firestore, collegeId: string, date: string, targets: readonly SessionTarget[]
): Promise<number> {
  const day = await loadOnDutyDay(db, collegeId, date);
  let changed = 0;
  const expireOnce = dateExpirer(collegeId);
  const bySection = new Map<string, Set<string>>();
  const sectionOf = new Map<string, SessionTarget>();
  for (const t of targets) {
    const k = `${t.section}|${t.year}`;
    sectionOf.set(k, t);
    const ids = bySection.get(k) ?? new Set<string>();
    for (const id of t.studentIds) ids.add(id);
    bySection.set(k, ids);
  }
  for (const [k, ids] of bySection) {
    for (const doc of await sessionsFor(db, collegeId, date, sectionOf.get(k)!)) {
      const n = await db.runTransaction(async (tx) => {
        const snap = await tx.get(doc.ref);
        if (!snap.exists) return 0;
        const s = snap.data() as StudentAttendanceSession;
        const submitted = s.status === "SUBMITTED";
        let diff = 0;
        const entries = s.entries.map((e) => {
          if (!ids.has(e.studentId)) return e;
          const cover = coverOf(day?.byStudent[e.studentId], s.periodNumber);
          let next = e;
          const heldByLock = e.locked === "UNIT" || e.locked === "EVENT";
          if (lockOfCover(cover)) next = applyOnDutyToEntries([e], day, s.periodNumber)[0];
          else if (heldByLock && cover === null) next = liftStaleGatePassLocks([e], day, s.periodNumber, submitted)?.[0] ?? e;
          else if (heldByLock && cover === "GATE_PASS") next = { ...e, status: "ABSENT", locked: "GATE_PASS" };
          if (next !== e) diff += 1;
          return next;
        });
        if (diff === 0) return 0;
        tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
        applyTallyDeltaInTx(tx, db, collegeId, s, { ...s, entries });
        return 1;
      });
      changed += n;
      if (n > 0) expireOnce(date);
    }
  }
  return changed;
}

/** Writes a unit's name beside its coverage on that day (shown with the lock). */
export function setOnDutyLabelInTx(tx: Transaction, db: Firestore, collegeId: string, date: string, key: string, label: string): void {
  tx.set(onDutyDayRef(db, collegeId, date), { date, labels: { [key]: label } }, { merge: true });
}
