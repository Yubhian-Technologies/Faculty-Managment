import { compareSubjects, type SubjectKind } from "@/lib/subjects/subjectOrder";
import type { MidMarksSheet } from "@/types/midMarks";

// A section's Mid marks, one column per subject (FROZEN sheets only - the Exam Cell's final marks): the report the
// HOD, the class in-charge and the Principal read and export (SL NO | Regd. No | Name | SUBJ1 | SUBJ2 ...).
// Pure - lib/midMarks/sectionReportServer.ts loads the sheets.

export type SectionMidMark = number | "AB" | null;

export interface SectionMidSubject { subjectId: string; code: string; name: string; max: number; facultyName: string; type?: string; isNonTeachingLoad?: boolean }
export interface SectionMidStudent { sl: number; studentId: string; rollNumber: string; name: string; marks: Record<string, SectionMidMark> }
export interface SectionMidReport {
  subjects: SectionMidSubject[];
  students: SectionMidStudent[];
  /** Subjects of the section whose sheet is not frozen yet (their marks are not shown). */
  pending: { code: string; name: string; status: string }[];
}

const STATUS_WORD: Record<string, string> = { DRAFT: "Being entered", SUBMITTED: "Waiting to freeze" };

/** The class key a sheet belongs to (course + year + branch + section + Mid). Not the semester: sheets of one section
 *  don't all carry it (VIT / VWU: some "1", some unset), and a section writes one Mid of a number per semester anyway. */
export const classKeyOf = (s: Pick<MidMarksSheet, "courseId" | "year" | "department" | "sectionName" | "midNumber">) =>
  [s.courseId, s.year ?? "", s.department, s.sectionName, s.midNumber].join("|");

/** The semester of a class: the one its sheets name most (sheets without one are ignored), or null. */
export function semesterOf(sheets: Pick<MidMarksSheet, "semester">[]): number | null {
  const n = new Map<number, number>();
  for (const s of sheets) if (s.semester != null) n.set(s.semester, (n.get(s.semester) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** `kinds` = each subject's type from its own record (a sheet does not carry it), for the column blocks. */
export function buildSectionMidReport(sheets: MidMarksSheet[], kinds: Map<string, Pick<SubjectKind, "type" | "isNonTeachingLoad">> = new Map()): SectionMidReport {
  const frozen = sheets.filter((s) => s.status === "FROZEN");
  const subjects: SectionMidSubject[] = frozen
    .map((s) => ({ subjectId: s.subjectId, code: s.subjectCode || s.subjectName, name: s.subjectName, max: s.sheet?.paperMax ?? 0, facultyName: s.facultyName,
      ...(kinds.get(s.subjectId)?.type ? { type: kinds.get(s.subjectId)!.type! } : {}),
      ...(kinds.get(s.subjectId)?.isNonTeachingLoad ? { isNonTeachingLoad: true } : {}),
    }))
    .sort(compareSubjects);
  // Two frozen sheets of one subject (two faculty sharing a section): one column, first sheet wins per student.
  const seen = new Set<string>();
  const cols = subjects.filter((x) => (seen.has(x.subjectId) ? false : (seen.add(x.subjectId), true)));
  const byStudent = new Map<string, SectionMidStudent>();
  for (const s of frozen) for (const e of s.entries ?? []) {
    const row = byStudent.get(e.studentId) ?? { sl: 0, studentId: e.studentId, rollNumber: e.rollNumber ?? "", name: e.name ?? "", marks: {} };
    if (row.marks[s.subjectId] == null) row.marks[s.subjectId] = e.absent ? "AB" : e.total ?? null;
    byStudent.set(e.studentId, row);
  }
  const students = [...byStudent.values()]
    .sort((a, b) => (a.rollNumber || "￿").localeCompare(b.rollNumber || "￿") || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, sl: i + 1 }));
  const frozenIds = new Set(cols.map((c) => c.subjectId));
  const pending = sheets
    .filter((s) => s.status !== "FROZEN" && !frozenIds.has(s.subjectId))
    .map((s) => ({ code: s.subjectCode || s.subjectName, name: s.subjectName, status: STATUS_WORD[s.status] ?? s.status }))
    .filter((p, i, all) => all.findIndex((x) => x.code === p.code) === i)
    .sort(compareSubjects);
  return { subjects: cols, students, pending };
}
