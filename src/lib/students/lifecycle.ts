import type { Section, StudentRecord } from "@/types";
import { semesterState } from "@/lib/college/semesterPhase";
import type { StoredSemester } from "@/lib/college/semesterDates";
import { semLabel } from "@/lib/academic/format";

// Holding a student back is two steps, because the junior batch's sections may not exist yet
// when someone is detained (e.g. mid-semester):
//   1. DETAIN  - flag the student. They stay where they are; nothing is moved.
//   2. PLACE   - later, when the cohort is promoted or the junior batch's sections exist, put
//                them into a section of the SAME year (they did not complete it) belonging to a
//                junior batch. They are then an ordinary student of that section again.
// Pure - it decides, the route writes.

type DetainableStudent = Pick<StudentRecord, "status" | "year" | "department" | "section" | "courseId" | "labBatch"> & {
  batch?: string; secondaryDepartment?: string | null; detainedUntil?: string | null;
};
type TargetSection = Pick<Section, "name" | "year" | "department" | "courseId" | "courseName" | "secondaryDepartments"> & { batch?: string };

/** First year of an admission batch ("2024-2028" / "2024-28" -> 2024); null when it has none. */
export function batchStartYear(batch: string | undefined | null): number | null {
  const m = /(\d{4})/.exec(batch ?? "");
  return m ? Number(m[1]) : null;
}

/** True unless both batches are known and the target is NOT a later (junior) one. */
export function isJuniorBatch(studentBatch: string | undefined, targetBatch: string | undefined): boolean {
  const a = batchStartYear(studentBatch);
  const b = batchStartYear(targetBatch);
  return a == null || b == null || b > a;
}

export type LifecyclePlan = { ok: true; update: Record<string, unknown> } | { ok: false; reason: string };

/**
 * How long a detained student stays in their section: until the Class-Work End of the semester they are detained
 * in, so that semester's attendance and marks stay complete. After it they leave the section's roster until placed.
 *   - semester running (OPENED / CLASS_WORK)  -> stay until its Class-Work End
 *   - class work already over (POSTING_ONLY / SETUP) -> leave now
 *   - no semester dates (NONE) -> not known: stay; taken out by hand or by placement
 */
export function detainedStay(
  timing: { semesters?: StoredSemester[] | null; pastSemesters?: StoredSemester[] | null } | null | undefined,
  now: Date,
): { leaveNow: boolean; until: string | null } {
  const state = semesterState(timing, now);
  if (state.phase === "NONE") return { leaveNow: false, until: null };
  if ((state.phase === "OPENED" || state.phase === "CLASS_WORK") && state.current) return { leaveNow: false, until: state.current.classWorkEnd };
  return { leaveNow: true, until: null };
}

/** The fields that take a detained student out of their section (they keep department, year and course). */
export function leaveSectionUpdate(now: Date, labBatch?: string | null): Record<string, unknown> {
  // The lab batch is kept aside so Remove can put it back.
  return { section: "", labBatch: "", detainedOutAt: now, updatedAt: now, ...(labBatch ? { labBatchBeforeExit: labBatch } : {}) };
}

/** True when the daily sweep should take this detained student out of their section today ("YYYY-MM-DD", IST). */
export function dueToLeaveSection(student: { status?: string; section?: string; detainedUntil?: string | null }, today: string): boolean {
  return student.status === "DETAINED" && !!student.section && !!student.detainedUntil && student.detainedUntil < today;
}

/** Step 1: flag the student as detained. They stay in the section until `stay.until`, or leave at once. */
export function planDetain(
  student: DetainableStudent,
  opts: { now: Date; reason?: string; stay?: { leaveNow: boolean; until: string | null }; semester?: number | null },
): LifecyclePlan {
  if (student.status === "GRADUATED") return { ok: false, reason: "A graduated student can't be detained" };
  if (student.status === "DISCONTINUED") return { ok: false, reason: "A discontinued student can't be detained" };
  if (student.status === "DETAINED") return { ok: false, reason: "The student is already detained" };
  const stay = opts.stay ?? { leaveNow: false, until: null };
  return {
    ok: true,
    update: {
      status: "DETAINED",
      detainedAt: opts.now,
      detainedReason: opts.reason ?? "",
      detainedFromYear: student.year,
      detainedFromSection: student.section || "",
      detainedFromDepartment: student.department,
      detainedFromSecondaryDepartment: student.secondaryDepartment ?? null,
      detainedFromCourseId: student.courseId ?? null,
      detainedFromBatch: student.batch ?? "",
      detainedUntil: stay.until,
      // The semester they miss: no exams or results for it; they study just that semester again with the junior batch.
      ...(opts.semester && opts.semester > 0 ? { detainedSemester: opts.semester } : {}),
      updatedAt: opts.now,
      ...(stay.leaveNow && student.section ? leaveSectionUpdate(opts.now, student.labBatch) : {}),
    },
  };
}

/** Step 2: place a detained student into the section they repeat the year in. */
export function planPlacement(
  student: DetainableStudent,
  target: TargetSection,
  opts: { studentCatalogId?: string; targetCatalogId?: string; now: Date; targetSemester?: number | null },
): LifecyclePlan {
  if (student.status !== "DETAINED") return { ok: false, reason: "Only a detained student can be placed to repeat the year" };
  if (target.year !== student.year) {
    return { ok: false, reason: `A detained student repeats the same year - pick a Year ${student.year} section` };
  }
  if (target.name === student.section && target.department === student.department && (target.courseId ?? null) === (student.courseId ?? null)) {
    return { ok: false, reason: "The student is already in this section - pick the section they will repeat the year in" };
  }
  if (!isJuniorBatch(student.batch, target.batch)) {
    return { ok: false, reason: "A detained student joins a junior batch - pick a section of a later batch" };
  }
  if (opts.studentCatalogId && opts.targetCatalogId && opts.studentCatalogId !== opts.targetCatalogId) {
    return { ok: false, reason: "The section belongs to a different programme" };
  }
  // They repeat only the semester they were detained in, with a batch that has reached it: placing them while the
  // junior batch is still in an earlier semester would make them sit that earlier semester (and its exams) again.
  const missed = (student as { detainedSemester?: number }).detainedSemester;
  if (missed && opts.targetSemester && opts.targetSemester > 0 && opts.targetSemester < missed) {
    return { ok: false, reason: `This batch is in Semester ${semLabel(opts.targetSemester, target.year)} now. The student was detained in Semester ${semLabel(missed, target.year)} and joins the batch only when it reaches Semester ${semLabel(missed, target.year)}` };
  }
  const secondary = target.secondaryDepartments ?? [];
  return {
    ok: true,
    update: {
      // Back to an ordinary student of the new section, so the year-end promotion picks them up.
      status: "REGULAR",
      detainedPlacedAt: opts.now,
      repeatingFromBatch: student.batch ?? "",
      detainedUntil: null,
      department: target.department,
      section: target.name,
      year: target.year,
      secondaryDepartment: secondary.length === 1 ? secondary[0] : null,
      courseId: target.courseId ?? null,
      course: target.courseName ?? null,
      // The new section's batch, not the one they were admitted with.
      ...(target.batch ? { batch: target.batch } : {}),
      // A lab batch belongs to the section it was set in.
      labBatch: "",
      // They rejoin in the semester they missed (never a number behind it).
      ...(missed ? { currentSemester: missed, semesterPromotedAt: opts.now } : {}),
      updatedAt: opts.now,
    },
  };
}
