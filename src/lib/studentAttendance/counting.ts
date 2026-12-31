import { calcPercent } from "./percentage";
import { countsFromJoining } from "./joiningDate";

// The ONE definition of "classes held" and "classes attended" for a student,
// shared by every student-attendance report and the student's own view. These
// used to be re-derived per route with different rules, so the same student got
// different percentages depending on which screen asked:
//   - some counted every submitted session for the subject, including a split
//     lab batch's session the student was never rostered on (silently marking
//     them absent for it);
//   - others collapsed sessions to one per subject per day, so a 3-period lab
//     block counted as a single class.
//
// The rule here: every SUBMITTED session is one period, and it counts for a
// student only if that student is on the session's own roster (`entries`) -
// which is already the right batch for a split lab, and correctly excludes
// sessions from before the student joined the section. Session ids are unique
// per (assignment, date, period), so there is nothing to dedupe.

/**
 * An ON_DUTY mark (an approved permission) counts as HELD and ATTENDED, exactly like Present
 * (decided 22/12/2026): being away on approved duty must never lower a percentage, and leaving
 * the period out instead made a student's percentage stuck while a proof was pending. The mark
 * stays "On Duty" for display. Every place that turns marks into held/attended must go through
 * `isAttendedMark`.
 */
export const isOnDutyMark = (mark: string | null | undefined): boolean => mark === "ON_DUTY";

/** Does this mark count as attended? Present, and On Duty (an approved permission). */
export const isAttendedMark = (mark: string | null | undefined): boolean => mark === "PRESENT" || mark === "ON_DUTY";

/**
 * A period spent on a permission, as the reports count it: On Duty, or Present given from a verified permission (the
 * entry keeps the mark held before it in `previousStatus`; a locked one is another cover, e.g. a unit's Present).
 * Both already count as attended; this is only the separate "Permission" figure.
 */
export const isPermissionEntry = (e: { status: string | null; previousStatus?: unknown; locked?: unknown }): boolean =>
  isOnDutyMark(e.status) || (e.status === "PRESENT" && e.previousStatus !== undefined && !e.locked);

/** Permission periods of one student, per subject (same classes as `tallyStudentBySubject`). */
export function permissionsBySubject(sessions: IndexedSession[], studentId: string, joinedOn?: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const { session } of sessions) {
    const entry = session.entries.find((e) => e.studentId === studentId);
    if (!entry || !countsFromJoining(session.date, joinedOn) || !isPermissionEntry(entry)) continue;
    out.set(session.subjectId, (out.get(session.subjectId) ?? 0) + 1);
  }
  return out;
}

export interface CountableSession {
  subjectId: string;
  /** "YYYY-MM-DD"; when present, lets a student's joining date leave out earlier sessions. */
  date?: string;
  status?: string;
  entries: { studentId: string; status: string | null }[];
}

export interface IndexedSession<S extends CountableSession = CountableSession> {
  session: S;
  /** studentId -> mark, built once so a report over N students doesn't rescan `entries` N times. */
  marks: Map<string, string | null>;
}

export function indexSessions<S extends CountableSession>(sessions: S[]): IndexedSession<S>[] {
  return sessions.map((session) => ({
    session,
    marks: new Map(session.entries.map((e) => [e.studentId, e.status])),
  }));
}

export interface HeldAttend {
  held: number;
  attended: number;
}

/** Held/attended for one student over `sessions` (all subjects together). */
export function tallyStudent(sessions: IndexedSession[], studentId: string, joinedOn?: string): HeldAttend {
  let held = 0;
  let attended = 0;
  for (const { session, marks } of sessions) {
    if (!marks.has(studentId)) continue;
    if (!countsFromJoining(session.date, joinedOn)) continue;
    held += 1;
    if (isAttendedMark(marks.get(studentId))) attended += 1;
  }
  return { held, attended };
}

/** Held/attended for one student, split by subject. */
export function tallyStudentBySubject(sessions: IndexedSession[], studentId: string, joinedOn?: string): Map<string, HeldAttend> {
  const out = new Map<string, HeldAttend>();
  for (const { session, marks } of sessions) {
    if (!marks.has(studentId)) continue;
    if (!countsFromJoining(session.date, joinedOn)) continue;
    const cur = out.get(session.subjectId) ?? { held: 0, attended: 0 };
    cur.held += 1;
    if (isAttendedMark(marks.get(studentId))) cur.attended += 1;
    out.set(session.subjectId, cur);
  }
  return out;
}

export function withPercent(v: HeldAttend): HeldAttend & { percentage: number | null } {
  return { ...v, percentage: calcPercent(v.attended, v.held) };
}

/**
 * Days on which a student was absent for EVERY period held for them that day
 * (a day they attended even one period does not count). Powers the "absent N
 * days" list; each submitted session is one period, as everywhere above.
 */
export function countFullyAbsentDays(
  sessions: IndexedSession<CountableSession & { date: string }>[],
  studentId: string,
  joinedOn?: string
): number {
  const byDate = new Map<string, { held: number; absent: number }>();
  for (const { session, marks } of sessions) {
    if (!marks.has(studentId)) continue;
    if (!countsFromJoining(session.date, joinedOn)) continue;
    const day = byDate.get(session.date) ?? { held: 0, absent: 0 };
    day.held += 1;
    if (!isAttendedMark(marks.get(studentId))) day.absent += 1;
    byDate.set(session.date, day);
  }
  let days = 0;
  for (const d of byDate.values()) if (d.held > 0 && d.absent === d.held) days += 1;
  return days;
}
