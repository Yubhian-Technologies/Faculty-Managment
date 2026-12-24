import { compareSubjects } from "@/lib/subjects/subjectOrder";
import type { Firestore } from "firebase-admin/firestore";
import { ceaRefs, loadAllCeaSettings } from "@/lib/cea/server";
import { ceaMarksCol } from "@/lib/cea/marksServer";
import { whenLabel } from "@/lib/cea/rules";
import type { CeaMarksSheet, CeaPlan, StudentRecord } from "@/types";

// One student's CIE (Continuous Internal Evaluation) marks, subject by subject and unit by unit, from the sheets of
// their current section (course + section, their branch incl. secondaryDepartment). Only SUBMITTED units carry marks.
// Shared by the student's own page (student/me/cea) and the Student Profile PDF.

export interface StudentCieUnit { unit: number; title: string; type: string; when: string; marks: number | null; absent: boolean; submitted: boolean }
export interface StudentCieSubject { subjectId: string; code: string; name: string; unitMarks: number; units: StudentCieUnit[]; total: number; outOf: number; submittedUnits: number }

export async function loadStudentCie(db: Firestore, collegeId: string, st: StudentRecord & { id: string }): Promise<StudentCieSubject[]> {
  if (!st.courseId || !st.section) return [];
  const branches = new Set([st.department, st.secondaryDepartment].filter(Boolean) as string[]);
  const sheets = (await ceaMarksCol(db, collegeId).where("courseId", "==", st.courseId).where("sectionName", "==", st.section).get()).docs
    .map((d) => d.data() as CeaMarksSheet)
    .filter((s) => branches.has(s.department) && (s.year == null || st.year == null || s.year === st.year));
  const subjectIds = [...new Set(sheets.map((s) => s.subjectId))];
  const [plans, settings] = await Promise.all([
    subjectIds.length ? db.getAll(...subjectIds.map((id) => ceaRefs(db, collegeId).plans.doc(id))) : Promise.resolve([]),
    loadAllCeaSettings(db, collegeId),
  ]);
  const planOf = new Map(plans.filter((p) => p.exists).map((p) => [p.id, p.data() as CeaPlan]));
  return subjectIds.map((id) => {
    const plan = planOf.get(id);
    const mine = sheets.filter((s) => s.subjectId === id);
    const first = mine[0];
    const unitMarks = first.unitMarks;
    const typeLabel = (t: string) => settings.find((x) => x.courseKey === plan?.courseKey && x.regulation === plan?.regulation)?.types.find((y) => y.id === t)?.label ?? t;
    const units = (plan?.units ?? mine.map((s) => ({ unit: s.unit, title: "", typeId: s.typeId, when: s.when }))).map((u) => {
      const s = mine.find((x) => x.unit === u.unit && x.status === "SUBMITTED");
      const e = s?.entries.find((x) => x.studentId === st.id);
      return { unit: u.unit, title: u.title, type: typeLabel(u.typeId), when: whenLabel(u.when), marks: s ? e?.marks ?? null : null, absent: !!e?.absent, submitted: !!s };
    }).sort((a, b) => a.unit - b.unit);
    const done = units.filter((u) => u.submitted);
    return {
      subjectId: id, code: first.subjectCode, name: first.subjectName, unitMarks, units,
      total: done.reduce((n, u) => n + (u.marks ?? 0), 0), outOf: units.length * unitMarks, submittedUnits: done.length,
    };
  }).sort(compareSubjects);
}
