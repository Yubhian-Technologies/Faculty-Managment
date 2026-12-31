import { compareSubjects } from "@/lib/subjects/subjectOrder";
import type { SubjectColumn, SubjectRangeStudentRow, SubjectStat } from "@/components/attendance/SubjectRangeSummaryTables";
import type { RegisterData, RegisterSubject } from "@/components/attendance/FacultyPeriodRegisterTables";

// Faculty Attendance Report > "All Sections": the per-section answers put together, one table per SUBJECT (an elective
// taught to four sections is one list), each student with their section. Students are listed section by section, in
// the order the section's own report gives them. In the merged data a subject's `assignmentId` is its subject id,
// because each section has its own assignment. Pure.

export interface SectionPart<T> { section: string; data: T }

export function mergeRange(parts: SectionPart<{ subjects: SubjectColumn[]; students: SubjectRangeStudentRow[] }>[]) {
  const subjects = new Map<string, SubjectColumn>();
  const students: SubjectRangeStudentRow[] = [];
  for (const { section, data } of parts) {
    const subjectOf = new Map(data.subjects.map((s) => [s.assignmentId, s]));
    for (const s of data.subjects) subjects.set(s.subjectId, { ...s, assignmentId: s.subjectId });
    for (const student of data.students) {
      // A subject taken under two assignments in one section (a lab beside its theory) adds up into one.
      const bySubject: Record<string, SubjectStat> = {};
      for (const [assignmentId, stat] of Object.entries(student.bySubject)) {
        const subject = subjectOf.get(assignmentId);
        if (!subject) continue;
        const before = bySubject[subject.subjectId];
        const held = (before?.held ?? 0) + stat.held;
        const attend = (before?.attend ?? 0) + stat.attend;
        const permission = (before?.permission ?? 0) + (stat.permission ?? 0);
        bySubject[subject.subjectId] = { held, attend, permission, percent: held > 0 ? Math.round((attend / held) * 10000) / 100 : null };
      }
      students.push({ ...student, bySubject, section });
    }
  }
  return { subjects: [...subjects.values()].sort((a, b) => compareSubjects({ name: a.subjectName }, { name: b.subjectName })), students };
}

export function mergeRegister(parts: SectionPart<RegisterData>[]): RegisterData {
  const bySubject = new Map<string, { section: string; table: RegisterSubject }[]>();
  for (const { section, data } of parts) {
    for (const table of data.subjects) bySubject.set(table.subjectId, [...(bySubject.get(table.subjectId) ?? []), { section, table }]);
  }
  const key = (c: { date: string; periodNumber: number | null }) => `${c.date}|${String(c.periodNumber ?? 0).padStart(3, "0")}`;
  const subjects = [...bySubject.entries()].map(([subjectId, tables]) => {
    // A column per date + period any of the sections had a class; a section without that class shows "-".
    const columns = [...new Map(tables.flatMap((t) => t.table.columns).map((c) => [key(c), c])).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, c]) => c);
    const students = tables.flatMap(({ section, table }) => {
      const at = new Map(table.columns.map((c, i) => [key(c), i]));
      return table.students.map((s) => ({ ...s, section, cells: columns.map((c) => { const i = at.get(key(c)); return i === undefined ? "-" : s.cells[i]; }) }));
    });
    const { subjectName, subjectCode } = tables[0].table;
    return { assignmentId: subjectId, subjectId, subjectName, subjectCode, classes: columns.length, columns, students };
  });
  return { subjects: subjects.sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode })) };
}
