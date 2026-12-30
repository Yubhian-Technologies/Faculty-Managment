// Students told about a class change one period before it (pure; the server is studentClassChangeServer.ts, run by the
// 15-minute job). A change = an ACCEPTED Adjust / Swap a Class leg or a leave substitute in force, read the same way as
// the student's own timetable (lib/students/classChanges.ts `lessonFor`), so the alert names the subject their
// attendance will be recorded under. Never says why the teacher is away.

import type { TimetableColumn } from "@/lib/timetable/gridModel";
import { LATE_GRACE_MINUTES, toMinutes } from "@/lib/alerts/timedAlerts";

/** Period 1, or the first period after lunch: told this many minutes before it starts. */
export const FIRST_PERIOD_LEAD_MINUTES = 15;

export type StudentClassChangeType = "STUDENT_CLASS_CHANGE" | "STUDENT_CLASS_CHANGE_CANCELLED";

/**
 * When the students of a period are told: from the start of the period before it (a short break between them does not
 * matter), or 15 minutes before it for Period 1 and the first period after lunch; until 5 minutes after it starts (a
 * run can be late, and a change confirmed at the last moment is still worth telling). Null = no clock time known.
 */
export function alertWindowOf(columns: TimetableColumn[], periodNumber: number): { from: number; start: number; until: number } | null {
  const i = columns.findIndex((c) => c.kind === "period" && c.periodNumber === periodNumber);
  if (i < 0) return null;
  const start = toMinutes(columns[i].startTime);
  if (start === null) return null;
  let from = start - FIRST_PERIOD_LEAD_MINUTES;
  for (let j = i - 1; j >= 0; j--) {
    const c = columns[j];
    if (c.kind === "break" && c.breakKind === "lunch") break;
    if (c.kind === "period") {
      const prev = toMinutes(c.startTime);
      if (prev !== null && prev < start) from = prev;
      break;
    }
  }
  return { from, start, until: start + LATE_GRACE_MINUTES };
}

export const inAlertWindow = (w: { from: number; until: number } | null, nowMin: number): boolean =>
  !!w && nowMin >= w.from && nowMin <= w.until;

/** "14:10" -> "02:10 PM". */
export function clock12(hhmm: string | undefined): string {
  const m = toMinutes(hhmm);
  if (m === null) return "";
  const h = Math.floor(m / 60), min = m % 60;
  return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0")}:${String(min).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export const timeRange12 = (start?: string, end?: string): string => {
  const s = clock12(start), e = clock12(end);
  return s && e ? `${s} – ${e}` : s;
};

const who = (subject: string, faculty: string) => (faculty ? `${subject} (${faculty})` : subject);

export interface ClassChangeText {
  periodNumber: number;
  originalSubject: string;
  originalFaculty: string;
  subject: string;
  faculty: string;
  /** A swap's other period in the same section, later the same day: where the replaced class went. */
  movedTo?: { periodNumber: number; startTime?: string; endTime?: string } | null;
}

/** The alert for a changed period: another subject = "Class Change", the same subject by another teacher = "Substitute Faculty". */
export function classChangeAlert(c: ClassChangeText, sameSubject: boolean): { title: string; message: string } {
  if (sameSubject) {
    return {
      title: `Substitute Faculty: Period ${c.periodNumber}`,
      message: `${c.subject} will be handled by ${c.faculty} instead of ${c.originalFaculty || "the regular faculty"}.`,
    };
  }
  let message = `${who(c.subject, c.faculty)} will be conducted instead of ${who(c.originalSubject, c.originalFaculty)}.`;
  if (c.movedTo) {
    const time = timeRange12(c.movedTo.startTime, c.movedTo.endTime);
    message += ` The latter class is moved to Period ${c.movedTo.periodNumber}${time ? ` (${time})` : ""}.`;
  }
  return { title: `Class Change: Period ${c.periodNumber}`, message };
}

export function classChangeCancelledAlert(c: Pick<ClassChangeText, "periodNumber" | "originalSubject" | "originalFaculty">): { title: string; message: string } {
  return {
    title: `Class Change Cancelled: Period ${c.periodNumber}`,
    message: `The class change has been cancelled. ${who(c.originalSubject, c.originalFaculty)} will be conducted as per the original timetable.`,
  };
}

/** What made the change: still in force while every source is. */
export interface ChangeSources {
  adjustmentId?: string | null;
  substituteFacultyId?: string | null;
}

export function sourcesInForce(s: ChangeSources, now: { adjustmentIds: Set<string>; substituteFacultyId?: string | null }): boolean {
  if (s.adjustmentId && !now.adjustmentIds.has(s.adjustmentId)) return false;
  if (s.substituteFacultyId && s.substituteFacultyId !== now.substituteFacultyId) return false;
  return !!(s.adjustmentId || s.substituteFacultyId);
}

/**
 * A change the students were told about is no longer in force and the class has not started: tell them it is back to
 * the timetable - unless something else changes that period now (its own alert says what runs instead).
 */
export function shouldTellCancelled(input: { inForce: boolean; otherChangeNow: boolean; start: number | null; nowMin: number; cancelled?: boolean }): boolean {
  if (input.cancelled || input.inForce || input.otherChangeNow) return false;
  return input.start !== null && input.nowMin < input.start;
}
