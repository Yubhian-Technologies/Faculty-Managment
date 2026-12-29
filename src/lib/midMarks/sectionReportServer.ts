import type { Firestore } from "firebase-admin/firestore";
import type { MidMarksSheet } from "@/types/midMarks";
import type { Section } from "@/types";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { midMarksSheetsCol } from "./server";
import { buildSectionMidReport, classKeyOf, semesterOf } from "./sectionReport";

// Who may read a section's frozen Mid marks (GET /api/college/mid-marks-report):
//   Principal / VP / Exam Cell / Super Admin - every section;
//   HOD - their own (and sub-) departments' sections in every year, plus the years of a branch they manage
//         (a Basic Science HOD and the first year of CSE / CSBS - canHodEditDepartmentYear, as the student pages);
//   a class in-charge (any faculty login) - the sections they are in charge of (Section.facultyInchargeUid).
// Mentors read their mentees' marks through the mentoring route (lib/mentoring/progress.ts).

type Db = Firestore;
export type ReportViewer = { collegeId: string; uid: string; role: string };
type SheetPlace = Pick<MidMarksSheet, "department" | "sectionId" | "sectionName" | "year" | "courseId">;

export interface MidReportClass {
  key: string; courseId: string; courseName: string; year: number | null; semester: number | null;
  department: string; sectionName: string; midNumber: number; frozen: number; total: number;
}

/** A test "may this viewer read this sheet's section" (async: the HOD's managed-year rule reads departments / courses
 *  once, then answers from memory). */
async function allowedTest(db: Db, v: ReportViewer): Promise<(s: SheetPlace) => Promise<boolean>> {
  if (["PRINCIPAL", "VICE_PRINCIPAL", "EXAM_CELL", "SUPER_ADMIN"].includes(v.role)) return async () => true;
  const tests: ((s: SheetPlace) => boolean | Promise<boolean>)[] = [];
  if (v.role === "HOD") {
    const hod = await loadHodStudentScope(db, v.collegeId, v.uid);
    const own = new Set([...hod.scope.ownDepartmentNames, ...hod.scope.childDepartmentNames]);
    const memo = new Map<string, Promise<boolean>>();
    tests.push((s) => {
      if (own.has(s.department)) return true;
      const k = `${s.department}|${s.year ?? ""}|${s.courseId}`;
      if (!memo.has(k)) memo.set(k, s.year == null ? Promise.resolve(false) : hod.canManage({ department: s.department, year: s.year, courseId: s.courseId } as never));
      return memo.get(k)!;
    });
  }
  // Class in-charge of a section (any faculty login, the HOD too).
  const ids = await getFacultyIdCandidates(db, v.collegeId, v.uid);
  if (ids.length) {
    const snap = await db.collection("colleges").doc(v.collegeId).collection("sections").where("facultyInchargeUid", "in", ids.slice(0, 30)).get();
    const mine = snap.docs.map((d) => ({ ...(d.data() as Section), id: d.id }));
    if (mine.length) tests.push((s) => mine.some((x) => (s.sectionId ? s.sectionId === x.id : x.name === s.sectionName && x.department === s.department && (s.year == null || Number(x.year) === s.year))));
  }
  return async (s) => {
    for (const t of tests) if (await t(s)) return true;
    return false;
  };
}

/** The classes (course + year + semester + branch + section + Mid) the viewer may open, with how many subjects are frozen. */
export async function listReportClasses(db: Db, v: ReportViewer): Promise<MidReportClass[]> {
  const ok = await allowedTest(db, v);
  const snap = await midMarksSheetsCol(db, v.collegeId)
    .select("courseId", "courseKey", "year", "semester", "department", "sectionId", "sectionName", "midNumber", "status").get();
  const courseIds = new Set<string>();
  const by = new Map<string, MidReportClass>();
  const semesters = new Map<string, MidMarksSheet[]>();
  for (const d of snap.docs) {
    const s = d.data() as MidMarksSheet;
    if (!(await ok(s))) continue;
    courseIds.add(s.courseId);
    const key = classKeyOf(s);
    const row = by.get(key) ?? { key, courseId: s.courseId, courseName: "", year: s.year ?? null, semester: null, department: s.department, sectionName: s.sectionName, midNumber: s.midNumber, frozen: 0, total: 0 };
    row.total++;
    semesters.set(key, [...(semesters.get(key) ?? []), s]);
    if (s.status === "FROZEN") row.frozen++;
    by.set(key, row);
  }
  const courses = courseIds.size ? await db.getAll(...[...courseIds].map((id) => db.collection("colleges").doc(v.collegeId).collection("courses").doc(id))) : [];
  const nameOf = new Map(courses.map((c) => [c.id, String((c.data() as { name?: string } | undefined)?.name ?? "")]));
  return [...by.values()]
    .filter((r) => r.frozen > 0)
    .map((r) => ({ ...r, courseName: nameOf.get(r.courseId) ?? "", semester: semesterOf(semesters.get(r.key) ?? []) }))
    .sort((a, b) => b.midNumber - a.midNumber || (a.year ?? 0) - (b.year ?? 0) || a.department.localeCompare(b.department) || a.sectionName.localeCompare(b.sectionName));
}

/** One class's report (see buildSectionMidReport), or null when the viewer may not open it. */
export async function loadClassReport(db: Db, v: ReportViewer, key: string) {
  const [courseId, year, department, sectionName, mid] = key.split("|");
  if (!courseId || !sectionName || !mid) return null;
  const ok = await allowedTest(db, v);
  const snap = await midMarksSheetsCol(db, v.collegeId).where("courseId", "==", courseId).where("sectionName", "==", sectionName).where("midNumber", "==", Number(mid)).get();
  const sheets = snap.docs.map((d) => d.data() as MidMarksSheet)
    .filter((s) => s.department === department && String(s.year ?? "") === year);
  if (!sheets.length) return null;
  for (const s of sheets) if (!(await ok(s))) return null;
  const course = await db.collection("colleges").doc(v.collegeId).collection("courses").doc(courseId).get();
  const subjectIds = [...new Set(sheets.map((s) => s.subjectId).filter(Boolean))];
  const subjectDocs = subjectIds.length
    ? await db.getAll(...subjectIds.map((id) => db.collection("colleges").doc(v.collegeId).collection("subjects").doc(id)))
    : [];
  const kinds = new Map(subjectDocs.map((d) => [d.id, (d.data() ?? {}) as { type?: string; isNonTeachingLoad?: boolean }]));
  return {
    courseName: String((course.data() as { name?: string } | undefined)?.name ?? ""),
    year: year ? Number(year) : null, semester: semesterOf(sheets), department, sectionName, midNumber: Number(mid),
    ...buildSectionMidReport(sheets, kinds),
  };
}
