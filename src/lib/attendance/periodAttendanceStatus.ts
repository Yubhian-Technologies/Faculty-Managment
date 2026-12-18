import type { StudentAttendanceSession, StudentAttendanceEntry, StudentAttendanceSessionStatus } from "@/types/studentAttendance";
import type { Timestamp } from "firebase/firestore";
import { periodsTouch } from "@/lib/timetable/periodAdjacency";

// Purely a display-time derivation, same convention as lateStatus.ts's
// isLateCheckIn - never written to Firestore, never affects the underlying
// StudentAttendanceSession. Shared by the Principal and HOD "Attendance
// Completion" views so both derive it identically from the same raw data.

export type PeriodAttendanceStatus = "ON_TIME" | "LATE" | "NOT_MARKED" | "PENDING" | "IN_PROGRESS";

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// The period's own end time, resolved to a real Date on `dateISO` in the
// college's local calendar (Asia/Kolkata, UTC+5:30 - matches collegeNow() in
// lib/timetable/currentPeriod.ts). Built from components rather than
// `new Date(...)` parsing so it isn't at the mercy of the deployment host's
// own timezone.
function periodEndInstant(dateISO: string, endTime: string): Date {
  const [y, m, d] = dateISO.split("-").map(Number);
  const minutes = toMinutes(endTime);
  // IST is UTC+5:30 with no DST - a UTC instant for "this local wall-clock
  // time" is just the wall-clock time minus the offset.
  return new Date(Date.UTC(y, m - 1, d, 0, minutes - 5 * 60 - 30, 0));
}

/**
 * Whether a faculty member completed one scheduled period's student
 * attendance, and how promptly - "on time" meaning submitted by the period's
 * own scheduled end time. `session` is the StudentAttendanceSession doc for
 * this exact (assignment, date, period), if one exists at all.
 */
export function resolvePeriodCompletionStatus(params: {
  dateISO: string;
  endTime: string; // "HH:MM", the period's own scheduled end
  // Relaxed constraint so callers can pass plain test doubles with a
  // `.toDate()`-able `submittedAt`; the production code only ever reads
  // `status`, `submittedAt?.toDate()`, `entries`, `totalStudents` and
  // `presentCount`.
  session:
    | {
        status: StudentAttendanceSessionStatus;
        submittedAt?: Timestamp | { toDate(): Date } | null;
        entries?: StudentAttendanceEntry[];
        totalStudents?: number;
        presentCount?: number;
      }
    | null
    | undefined;
  now?: Date;
}): PeriodAttendanceStatus {
  const { dateISO, endTime, session, now = new Date() } = params;
  const periodEnd = periodEndInstant(dateISO, endTime);

  if (session?.status === "SUBMITTED") {
    const submittedAt = session.submittedAt as Timestamp | null | undefined;
    if (!submittedAt) return "ON_TIME"; // submitted but no timestamp on record - don't penalize
    return submittedAt.toDate().getTime() <= periodEnd.getTime() ? "ON_TIME" : "LATE";
  }

  // DRAFT with partial marks — abandoned but not empty, distinct from never-opened
  if (session?.status === "DRAFT") {
    const entries = (session as unknown as { entries?: { status: string | null }[] }).entries;
    const total = (session as unknown as { totalStudents?: number }).totalStudents ?? entries?.length ?? 0;
    const marked = entries ? entries.filter((e) => e.status != null).length : 0;
    if (marked > 0 && marked < total) return "IN_PROGRESS";
    if (total === 0 && marked > 0) return "IN_PROGRESS";
  }

  // No SUBMITTED session yet - only a real gap once the period has actually
  // ended; still in progress (or scheduled for a future date) reads as
  // PENDING so a Principal checking mid-class doesn't see a false "missed".
  return now.getTime() < periodEnd.getTime() ? "PENDING" : "NOT_MARKED";
}

export interface BlockPeriodLike {
  assignmentId: string;
  periodNumber: number;
  endTime: string;
  /** The period's own start / end (not its posting close). With both, two periods join one block only when the first
   *  ends exactly when the next starts - a Lunch or Short Break between them keeps them separate. */
  startTime?: string;
  periodEndTime?: string;
  sectionId?: string | null;
  labBatch?: string | null;
}

/**
 * Resolves the effective completion `endTime` for each slot on a single day: consecutive periods
 * sharing the same class (`assignmentId`, `sectionId`, `labBatch`) form a continuous block (e.g. a
 * 3-period lab in periods 5, 6, 7) and share the block's final `endTime` so marking attendance
 * during any period of the lab counts all periods in the block as `ON_TIME`.
 */
export function blockEffectiveEndTimes(periods: readonly BlockPeriodLike[]): string[] {
  if (periods.length === 0) return [];
  const indexed = periods.map((p, i) => ({ p, i })).sort((a, b) => a.p.periodNumber - b.p.periodNumber);
  const out = periods.map((p) => p.endTime);

  const sameClass = (a: BlockPeriodLike, b: BlockPeriodLike) =>
    a.assignmentId === b.assignmentId &&
    (a.sectionId ?? "") === (b.sectionId ?? "") &&
    (a.labBatch ?? "") === (b.labBatch ?? "");

  let start = 0;
  while (start < indexed.length) {
    let end = start;
    while (
      end + 1 < indexed.length &&
      indexed[end + 1].p.periodNumber === indexed[end].p.periodNumber + 1 &&
      periodsTouch(indexed[end].p.periodEndTime, indexed[end + 1].p.startTime) &&
      sameClass(indexed[start].p, indexed[end + 1].p)
    ) {
      end += 1;
    }
    if (end > start) {
      let maxEnd = indexed[start].p.endTime;
      for (let k = start + 1; k <= end; k++) {
        const cand = indexed[k].p.endTime;
        if (cand && (!maxEnd || toMinutes(cand) > toMinutes(maxEnd))) {
          maxEnd = cand;
        }
      }
      for (let k = start; k <= end; k++) {
        out[indexed[k].i] = maxEnd;
      }
    }
    start = end + 1;
  }
  return out;
}
