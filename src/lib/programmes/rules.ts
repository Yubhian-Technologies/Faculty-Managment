// Honors and Minor classes: subjects with the HONORS / MINOR curriculum category, taken only by the students who
// opted. A class is one subject of one offering department in one semester; its students come from several sections
// (and, for Minors, several branches). Timetable slots and assignments carry the elective tags (electiveGroupId =
// classId, electiveBatch = "1") plus `programme`; attendance is kept apart, in `programmeAttendance`.

export type ProgrammeKind = "HONORS" | "MINOR";
export const PROGRAMME_LABELS: Record<ProgrammeKind, string> = { HONORS: "Honors", MINOR: "Minor" };
export const PROGRAMME_BATCH = "1";
/** A class can be split into batches ("1", "2", ...), each with its own faculty, periods and students. Batch "1" always exists. */
export const MAX_PROGRAMME_BATCHES = 8;
export const programmeBatchLabel = (batch: string) => `Batch ${batch}`;
/** A stored or posted batch value: a plain number from 1 to MAX_PROGRAMME_BATCHES, else the first batch. */
export function cleanProgrammeBatch(v: unknown): string {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_PROGRAMME_BATCHES ? String(n) : PROGRAMME_BATCH;
}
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

/**
 * Why a student can't join a class because of their branch, or null. Honors = the offering department's own students only;
 * a Minor = students of OTHER departments only (the offering department never adds its own students to its Minor).
 */
export function programmeBranchBlock(
  kind: ProgrammeKind, offeringDepartment: string, student: { department?: string | null; secondaryDepartment?: string | null },
): string | null {
  const own = [student.department, student.secondaryDepartment].includes(offeringDepartment);
  if (kind === "HONORS" && !own) return `Honors is for ${offeringDepartment} students`;
  if (kind === "MINOR" && own) return `A Minor of ${offeringDepartment} is for students of other departments`;
  return null;
}

export const programmeClassId = (subjectId: string, departmentId: string) => `${CLASS_PREFIX}${subjectId}_${departmentId}`;
export const isProgrammeClassId = (groupId: unknown): boolean => typeof groupId === "string" && groupId.startsWith(CLASS_PREFIX);
/** A slot or assignment of a Honors / Minor class - left out of every regular-class flow. */
export const isProgramme = (x: { programme?: unknown } | null | undefined): boolean => x?.programme === "HONORS" || x?.programme === "MINOR";

/** Doc id of the class's own record (faculty, periods) for a term. */
export const programmeTermId = (classId: string, academicYear: string, semester: number) => `${classId}__${academicYear}__s${semester}`;

// Batch 1 keeps the id it always had (so every existing record is still found); another batch adds a suffix.
export const programmeAttendanceId = (classId: string, academicYear: string, semester: number, date: string, periodNumber: number, batch: string = PROGRAMME_BATCH) =>
  `${programmeTermId(classId, academicYear, semester)}_${date}_${periodNumber}${batch === PROGRAMME_BATCH ? "" : `_b${batch}`}`;

export interface ProgrammePeriod { day: string; periodNumber: number; startTime: string; endTime: string; classroom?: string }

export const PROGRAMME_ATTENDANCE_MESSAGE =
  "Unable to mark this class here. Faculty mark it on Mark Attendance; the HOD or Principal changes it under Honors / Minor Attendance Correction.";

export const PROGRAMME_SUBJECT_MESSAGE =
  "Unable to assign this subject here. Honors and Minor subjects are managed on the Honors / Minors tab of Subject Allocation.";
