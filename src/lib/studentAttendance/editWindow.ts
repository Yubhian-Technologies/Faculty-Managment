import type { Firestore } from "firebase-admin/firestore";
import type { CourseYearTiming } from "@/types";
import { getISTParts } from "@/lib/attendance/istTime";
import { loadEffectiveTiming, semesterOnDate } from "@/lib/college/semester";
import { attendancePostingCheck, semesterState } from "@/lib/college/semesterPhase";

// When the Department Office may post or correct STUDENT attendance after the fact.
//
// Staff attendance has its own 26th-25th cycle (lib/attendance/attendanceWindow.ts). Students have the month rule
// below (the current month, up to the 25th), and a record may also be corrected for the whole SEMESTER it belongs to: a date is editable while it falls in the
// same semester (per the course-year's configured semester dates) as today. The old month rule still applies on
// top, so this is never narrower than before; a course-year with no semesters configured keeps only the month rule.

export const STUDENT_EDIT_WINDOW_CLOSED_MESSAGE =
  "Student attendance can only be corrected during the semester it belongs to (or for the current month, up to the 25th). This semester has ended, so the record is view-only.";

function monthRuleOpen(recordDate: Date, now: Date): boolean {
  if (Number.isNaN(recordDate.getTime())) return false;
  const record = getISTParts(recordDate);
  const today = getISTParts(now);
  return record.year === today.year && record.month === today.month && today.day <= 25;
}

/**
 * With semester dates set (lib/college/semesterPhase.ts) a record is correctable only while its own semester's
 * posting is open - Semester Start .. Semester End, for a class day of that semester; after the Semester End it
 * is history (view-only). A course-year without semester dates keeps the old rules: the current month up to the
 * 25th, or the same semester as today.
 */
export function studentEditWindowOpen(
  recordDate: Date,
  timing: Pick<CourseYearTiming, "semesters" | "pastSemesters"> | null | undefined,
  now: Date = new Date()
): boolean {
  if (semesterState(timing, now).phase !== "NONE") return attendancePostingCheck(timing, recordDate, now).ok;
  if (monthRuleOpen(recordDate, now)) return true;
  const recordSemester = semesterOnDate(timing, recordDate);
  return recordSemester != null && recordSemester === semesterOnDate(timing, now);
}

/** Same rule for a stored session: resolves its section's course-year timing (only when the month rule is closed). */
export async function isStudentAttendanceEditOpen(
  db: Firestore,
  collegeId: string,
  session: { sectionId?: string; year?: number },
  recordDate: Date,
  now: Date = new Date()
): Promise<boolean> {
  if (!session.sectionId || session.year == null) return monthRuleOpen(recordDate, now);
  const section = await db.collection("colleges").doc(collegeId).collection("sections").doc(session.sectionId).get();
  const courseId = (section.data() as { courseId?: string } | undefined)?.courseId;
  if (!courseId) return monthRuleOpen(recordDate, now);
  return studentEditWindowOpen(recordDate, await loadEffectiveTiming(db, collegeId, courseId, session.year), now);
}
