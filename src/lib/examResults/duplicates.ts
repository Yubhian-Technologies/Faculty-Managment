import type { ExamResultRecord } from "@/types/examResults";

// The last check before Publish: a result already published for the same student and sitting in another sheet.
// Regular: once per semester and batch. Supplementary: once per exam month and subject. Revaluation: once per
// revalued sitting and subject.

type Row = Pick<ExamResultRecord, "batchId" | "studentId" | "rollNumber" | "examType" | "batch" | "examHeld" | "revaluesBatchId" | "subjects">;

export function alreadyPublished(sheet: Row[], published: Row[]): string[] {
  const byStudent = new Map<string, Row[]>();
  for (const r of published) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), r]);
  const clash = (a: Row, b: Row) => {
    if (a.batchId === b.batchId || a.examType !== b.examType) return false;
    if (a.examType === "REGULAR") return (a.batch ?? "") === (b.batch ?? "");
    const same = a.examType === "SUPPLEMENTARY" ? a.examHeld === b.examHeld : a.revaluesBatchId === b.revaluesBatchId;
    const codes = new Set((b.subjects ?? []).map((s) => s.subjectCode));
    return same && (a.subjects ?? []).some((s) => codes.has(s.subjectCode));
  };
  return sheet.filter((a) => (byStudent.get(a.studentId) ?? []).some((b) => clash(a, b))).map((a) => a.rollNumber);
}
