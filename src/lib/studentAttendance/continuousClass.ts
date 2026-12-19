// Are two periods of one faculty member's day the same class, so that back-to-back they are marked as one block?
// The one rule for Mark Attendance's grouping, the posting window (lib/timetable/currentPeriod.ts) and Missed Classes:
// when the page and the server judged this differently, only the first hour of a block could be posted.
export interface ContinuousClassPeriod {
  assignmentId: string;
  sectionId?: string | null;
  subjectId?: string | null;
  /** The batch in force (effectiveLabBatch), never a timetable slot's raw label. */
  labBatch?: string | null;
  crt?: boolean;
  electiveBatch?: string | null;
  startTime?: string | null;
  endTime?: string | null;
}

function toMins(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function sameContinuousClass(a: ContinuousClassPeriod, b: ContinuousClassPeriod): boolean {
  if ((a.sectionId ?? "") !== (b.sectionId ?? "")) return false;
  if ((a.labBatch || null) !== (b.labBatch || null)) return false;
  if (!!a.crt !== !!b.crt) return false;
  const aStart = a.startTime ? toMins(a.startTime) : null;
  const aEnd = a.endTime ? toMins(a.endTime) : null;
  const bStart = b.startTime ? toMins(b.startTime) : null;
  const bEnd = b.endTime ? toMins(b.endTime) : null;
  if (aStart != null && aEnd != null && bStart != null && bEnd != null) {
    // Only continuous when one period ends right where the next starts (no break in between).
    if (aEnd !== bStart && bEnd !== aStart) return false;
  }
  // Each CRT period has an assignment of its own; so can two hours of one subject in one section.
  if (a.crt || a.assignmentId === b.assignmentId) return true;
  return !!a.sectionId && !!a.subjectId && a.subjectId === b.subjectId && (a.electiveBatch ?? "") === (b.electiveBatch ?? "");
}
