// Unifies every source of "who teaches what" into two grouped table shapes -
// current (the live current teaching assignments + the Module 2 static course
// summary) and past (structured past teaching assignments, which carry a
// pass % current rows never have). Used by both the resume
// (src/lib/pdf/resumeTemplate.ts) and the Edit Faculty Details page
// (TeachingLoadTable) so the two always agree, and both keep current/past
// visually separated rather than intermixed.
import { semLabel } from "@/lib/academic/format";
import { loadAfterCrt, isCrtAssignmentActiveOn } from "@/lib/crt/rules";
import { istDateKey } from "@/lib/attendance/istTime";
import { toRoman, formatShortCourseName } from "@/lib/academic/format";

export interface TeachingLoadRow {
  academicYear?: string;
  courseName?: string; // the degree/program, e.g. "B.Tech" - NOT the branch
  department?: string; // the branch, e.g. "CSE" - the faculty member's own department
  year?: number; // which year/class within the course, e.g. 1..4
  section?: string;
  semester?: string | number;
  subject?: string;
  /** Bare subject name and acronym, for the download's bottom list (`subject` keeps the code in brackets). */
  subjectName?: string;
  shortCode?: string;
  hoursPerWeek?: number;
  passPercentage?: number;
  studentFeedback?: number;
}

export interface TeachingLoadGroups {
  current: TeachingLoadRow[];
  past: TeachingLoadRow[];
}

// Combines Year+Degree / Semester / Section into one column, for both the
// resume PDF and the Edit Faculty Details preview table. Year renders as
// "IV B.Tech." (roman numeral + short degree name, e.g. "B.Tech"/"MBA" from
// `courseName` - see its own doc-comment) rather than the branch/department
// name, which this column deliberately omits. Falls back to courseName alone
// only for the Module 2 static course rows, which never carry a year and
// would otherwise show nothing identifying in this column.
export function formatClassColumn(row: TeachingLoadRow): string {
  const yearCourse = row.year != null
    ? `${[toRoman(row.year), formatShortCourseName(row.courseName)].filter(Boolean).join(" ")}.`
    : row.courseName;
  const parts = [
    yearCourse || undefined,
    row.semester != null && row.semester !== "" ? String(row.semester) : undefined,
    row.section || undefined,
  ].filter((p): p is string => !!p);
  return parts.join(" / ");
}

interface CurrentAssignmentLike {
  courseName?: string;
  year?: number;
  sectionName?: string;
  subjectName?: string;
  subjectCode?: string;
  shortCode?: string;
  hoursPerWeek?: number;
  /** Periods a week CRT currently takes from this subject (lib/crt): the hours shown are hoursPerWeek less this. */
  crtReducedHours?: number;
  // Set on assignments of a hand-typed (custom) or non-teaching subject - kept off the resume/teaching load.
  excludeFromResume?: boolean;
  isNonTeachingLoad?: boolean;
  subjectType?: string;
  // Every assignment (current or past) carries which academic year/semester it
  // belongs to. `isPast` additionally marks a structured past teaching
  // assignment (added via "Add Past Teaching Assignment" in the Current
  // Teaching Assignments editor) - the only thing that unlocks `passPercentage`.
  assignmentAcademicYear?: string;
  assignmentSemester?: string;
  isPast?: boolean;
  // Derived by the server (lib/teaching/assignmentSemester.ts): its semester has ended - listed under Previous,
  // kept as it was.
  semesterEnded?: boolean;
  /** The live assignment's own semester / academic year (a finished semester's row shows them). */
  timetableSemester?: number | null;
  academicYear?: string;
  passPercentage?: number;
  studentFeedback?: number;
}

interface StaticCourseLike {
  code?: string;
  name?: string;
  weeklyCreditHours?: number;
}

function toRow(a: CurrentAssignmentLike, department?: string): TeachingLoadRow {
  return {
    // A finished semester's live assignment (Previous) shows which semester / year it was.
    academicYear: a.assignmentAcademicYear ?? (a.semesterEnded ? a.academicYear : undefined),
    courseName: a.courseName,
    department,
    year: a.year,
    section: a.sectionName,
    semester: a.assignmentSemester ?? (a.semesterEnded && a.timetableSemester != null ? `Semester ${semLabel(a.timetableSemester, a.year)}` : undefined),
    subjectName: a.subjectName,
    shortCode: a.shortCode || a.subjectCode,
    subject: a.subjectCode ? `${a.subjectName ?? ""} (${a.subjectCode})`.trim() : a.subjectName,
    hoursPerWeek: a.crtReducedHours ? loadAfterCrt(a.hoursPerWeek, a.crtReducedHours) : a.hoursPerWeek,
    passPercentage: a.isPast ? a.passPercentage : undefined,
    studentFeedback: a.isPast ? a.studentFeedback : undefined,
  };
}

export function buildTeachingLoadRows(input: {
  currentAssignments?: CurrentAssignmentLike[];
  staticCourses?: StaticCourseLike[];
  // The faculty member's own department (the "branch") - the same for every
  // row, since a person's teaching assignments are all within their own
  // department; not derived per-assignment (assignments don't track it).
  department?: string;
}): TeachingLoadGroups {
  const assignments = (input.currentAssignments ?? []).filter(
    (a) => !a.excludeFromResume && !a.isNonTeachingLoad && a.subjectType !== "NON_TEACHING" && (a.courseName || a.subjectName)
  );
  const past = (a: CurrentAssignmentLike) => !!a.isPast || !!a.semesterEnded;
  const currentAssignmentRows = assignments.filter((a) => !past(a)).map((a) => toRow(a, input.department));
  const pastAssignmentRows = assignments.filter(past).map((a) => toRow(a, input.department));

  const staticCourses: TeachingLoadRow[] = (input.staticCourses ?? [])
    .filter((c) => c.name || c.code)
    .map((c) => ({
      courseName: c.code ? `${c.name ?? ""} (${c.code})`.trim() : c.name,
      hoursPerWeek: c.weeklyCreditHours,
    }));

  return {
    current: [...currentAssignmentRows, ...staticCourses],
    past: pastAssignmentRows,
  };
}
