// Honors and Minor classes: subjects with the HONORS / MINOR curriculum category, taken only by the students who
// opted. A class is one subject of one offering department in one semester; its students come from several sections
// (and, for Minors, several branches). Timetable slots and assignments carry the elective tags (electiveGroupId =
// classId, electiveBatch = "1") plus `programme`; attendance is kept apart, in `programmeAttendance`.

export type ProgrammeKind = "HONORS" | "MINOR";
export const PROGRAMME_LABELS: Record<ProgrammeKind, string> = { HONORS: "Honors", MINOR: "Minor" };
export const PROGRAMME_BATCH = "1";
/** Honors / Minor attendance: one document per class, date and period. */
export const PROGRAMME_ATTENDANCE = "programmeAttendance";
const CLASS_PREFIX = "prog_";

/** A college may number its own codes (MINOR-II), so a trailing number or roman numeral is ignored. */
export function programmeKindOf(category: unknown): ProgrammeKind | null {
  const raw = typeof category === "string" ? category.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim() : "";
  const base = raw.replace(/(?: (?:[IVX]+|\d+))+$/, "");
  if (["HONORS", "HONOURS", "HONOR", "HONOUR"].includes(base)) return "HONORS";
  if (["MINOR", "MINORS", "MINOR DEGREE"].includes(base)) return "MINOR";
  return null;
}

export const programmeClassId = (subjectId: string, departmentId: string) => `${CLASS_PREFIX}${subjectId}_${departmentId}`;
export const isProgrammeClassId = (groupId: unknown): boolean => typeof groupId === "string" && groupId.startsWith(CLASS_PREFIX);
/** A slot or assignment of a Honors / Minor class - left out of every regular-class flow. */
export const isProgramme = (x: { programme?: unknown } | null | undefined): boolean => x?.programme === "HONORS" || x?.programme === "MINOR";

/** Doc id of the class's own record (faculty, periods) for a term. */
export const programmeTermId = (classId: string, academicYear: string, semester: number) => `${classId}__${academicYear}__s${semester}`;

export const programmeAttendanceId = (classId: string, academicYear: string, semester: number, date: string, periodNumber: number) =>
  `${programmeTermId(classId, academicYear, semester)}_${date}_${periodNumber}`;

export interface ProgrammePeriod { day: string; periodNumber: number; startTime: string; endTime: string; classroom?: string }

export const PROGRAMME_ATTENDANCE_MESSAGE =
  "Unable to mark this class here. Faculty mark it on Mark Attendance; the HOD or Principal changes it under Honors / Minor Attendance Correction.";

export const PROGRAMME_SUBJECT_MESSAGE =
  "Unable to assign this subject here. Honors and Minor subjects are managed on the Honors / Minors tab of Subject Allocation.";
