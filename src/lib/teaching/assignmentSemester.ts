import type { Firestore } from "firebase-admin/firestore";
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
