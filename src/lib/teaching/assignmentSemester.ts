import type { Firestore } from "firebase-admin/firestore";
import { displayDate } from "@/lib/college/academicSession";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { semesterState } from "@/lib/college/semesterPhase";
import { fromStored, istDay } from "@/lib/college/semesterDates";
import type { CourseYearTiming } from "@/types";

// Where a teaching assignment stands against its own course-year's semester dates:
//   CURRENT   the load semester (loadSemester: running until its Class-Work End; after it - posting only, and
//             in the gap - the next one being prepared) - teaching load, workload, class adjustments and leave
//             substitutes count only these
//   ENDED     a semester whose Class-Work End has passed - history ("Previous" on the Teaching Load), kept as is.
//             Attendance posting for its class days stays open until its Semester End (lib/college/semesterPhase.ts)
//   UPCOMING  a semester not started yet, assigned ahead while another one runs
// Recorded past assignments (isPast) are ENDED. An assignment with no semester tag, or whose course-year has no
// semester dates, is CURRENT exactly as before - nothing that counts today stops counting.
// Marks entry (internal, CIE, Mid) deliberately does not use this: it carries on after class work ends.

export type AssignmentSemesterStatus = "CURRENT" | "ENDED" | "UPCOMING";

export interface AssignmentSemesterFields { isPast?: boolean; timetableSemester?: number | null; courseId?: string; year?: number | null }

/**
 * The semester whose teaching load counts on a date: the running one while its class work lasts; once its class
 * work has ended (posting only) the next semester - when it is set - else none (SEMESTERS_ENDED, nothing counts until
 * the HOD assigns the next semester); between semesters the next one (resolveCurrentSemester). Null = the
 * course-year has no semester dates (everything counts, as before).
 */
export function loadSemester(timing: Pick<CourseYearTiming, "semesters"> | null | undefined, now: Date = new Date()): number | null {
  const state = semesterState(timing as never, now);
  if (state.phase === "POSTING_ONLY") return state.upcoming?.semester ?? SEMESTERS_ENDED;
  return resolveCurrentSemester(timing, now);
}

export function assignmentSemesterStatus(a: AssignmentSemesterFields, timing: Pick<CourseYearTiming, "semesters"> | null | undefined, now: Date = new Date()): AssignmentSemesterStatus {
  if (a.isPast) return "ENDED";
  if (a.timetableSemester == null) return "CURRENT";
  if (matchesCurrentSemester(a.timetableSemester, loadSemester(timing, now))) return "CURRENT";
  const entry = fromStored(timing?.semesters).find((s) => s.semester === a.timetableSemester);
  // Not in the live list any more (replaced by next year's dates) = an earlier, finished one.
  return entry && entry.start > istDay(now) ? "UPCOMING" : "ENDED";
}

/** A per-request classifier: loads each course-year's timing once (shared-year managers included). */
export function assignmentSemesterClassifier(db: Firestore, collegeId: string, now: Date = new Date()) {
  const timings = new Map<string, Promise<CourseYearTiming | null>>();
  const timingOf = (courseId: string, year: number) => {
    const key = `${courseId}_${year}`;
    let hit = timings.get(key);
    if (!hit) { hit = loadEffectiveTiming(db, collegeId, courseId, year); timings.set(key, hit); }
    return hit;
  };
  return async (a: AssignmentSemesterFields): Promise<AssignmentSemesterStatus> => {
    if (a.isPast) return "ENDED";
    if (a.timetableSemester == null || !a.courseId || a.year == null) return "CURRENT";
    return assignmentSemesterStatus(a, await timingOf(a.courseId, Number(a.year)), now);
  };
}

/** Adds `semesterEnded: true` to a finished semester's assignments (not to recorded past ones, already isPast). */
export async function markEndedAssignments<T extends AssignmentSemesterFields>(db: Firestore, collegeId: string, list: T[], now: Date = new Date()): Promise<(T & { semesterEnded?: true })[]> {
  const status = assignmentSemesterClassifier(db, collegeId, now);
  const ended = await Promise.all(list.map(async (a) => !a.isPast && (await status(a)) === "ENDED"));
  return list.map((a, i) => (ended[i] ? { ...a, semesterEnded: true as const } : a));
}

export interface CompletedSemesterCheckInput {
  isPast?: boolean;
  semesterStatus?: string | null;
  timetableSemester?: number | null;
  semester?: number | null;
  academicYear?: string | null;
  courseId?: string;
  year?: number | null;
}

/**
 * Returns a rejection message if an assignment belongs to a completed semester (Semester End has passed),
 * regardless of what `isPast` the client sends. Manual resume-only `isPast: true` rows without a completed
 * course-year semester remain editable so faculty/HOD can still update historical pass % / feedback.
 */
export function completedSemesterLockError(
  a: CompletedSemesterCheckInput,
  timing: Pick<CourseYearTiming, "semesters" | "pastSemesters"> | null | undefined,
  now: Date = new Date(),
): string | null {
  if (a.semesterStatus === "ENDED") {
    return "This assignment belongs to a completed semester and cannot be changed.";
  }
  const semNum = a.timetableSemester ?? a.semester ?? null;
  if (semNum == null || !timing) return null;

  const today = istDay(now);
  const live = fromStored(timing.semesters);
  const past = fromStored(timing.pastSemesters);
  const all = [...live, ...past];

  const bySession = a.academicYear
    ? all.find((s) => s.semester === semNum && s.academicYear === a.academicYear)
    : undefined;
  const entry = bySession ?? live.find((s) => s.semester === semNum) ?? past.find((s) => s.semester === semNum);
  if (entry && entry.end < today) {
    return `Semester ${semNum} ended on ${displayDate(entry.end)}. Completed semester data is kept as history and can't be changed.`;
  }

  if (live.length > 0) {
    const liveEntry = live.find((s) => s.semester === semNum);
    const sessionReplaced = !!liveEntry && !!a.academicYear && !!liveEntry.academicYear && a.academicYear !== liveEntry.academicYear;
    if (!liveEntry || sessionReplaced) {
      return `Semester ${semNum} has already ended. Completed semester data is kept as history and can't be changed.`;
    }
  }
  return null;
}

/**
 * True once the Semester End of a semester number has passed (or next year's dates replaced it). Unlike ENDED above it
 * stays false through posting only, when attendance is still being posted. No tag / no semester dates = false.
 */
export function semesterIsOver(
  semester: number | null | undefined,
  timing: Pick<CourseYearTiming, "semesters" | "pastSemesters"> | null | undefined,
  now: Date = new Date(),
): boolean {
  return completedSemesterLockError({ timetableSemester: semester }, timing, now) !== null;
}

/** Loads the course-year's effective timing and checks `completedSemesterLockError`. */
export async function loadCompletedSemesterLockError(
  db: Firestore,
  collegeId: string,
  a: CompletedSemesterCheckInput,
  now: Date = new Date(),
): Promise<string | null> {
  if (a.semesterStatus === "ENDED") {
    return "This assignment belongs to a completed semester and cannot be changed.";
  }
  const semNum = a.timetableSemester ?? a.semester ?? null;
  if (semNum == null || !a.courseId || a.year == null) return null;
  const timing = await loadEffectiveTiming(db, collegeId, a.courseId, Number(a.year));
  return completedSemesterLockError(a, timing, now);
}
