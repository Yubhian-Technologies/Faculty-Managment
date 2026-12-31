import type { Firestore } from "firebase-admin/firestore";
import { compareStudentsForList } from "@/lib/students/listOrder";
import type { StudentRecord } from "@/types";

// The students of one elective batch and the sections they sit in. An elective batch is taught by one faculty and its
// students come from several sections; each of those sections gets a normal assignment (and timetable slot) for it.

export interface BatchSection { id: string; department: string; name: string; courseId: string; courseName: string; year: number }
export interface BatchStudentRow { student: StudentRecord; sectionId: string }

export interface BatchRoster {
  students: BatchStudentRow[];
  sections: BatchSection[];
  /** Students whose section could not be found (named for the error message). */
  unresolved: string[];
}

export async function batchRoster(
  db: Firestore, collegeId: string,
  q: { groupId: string; subjectId: string; batch: string; academicYear: string; semester: number },
): Promise<BatchRoster> {
  const college = db.collection("colleges").doc(collegeId);
  const enrolled = await college.collection("openElectiveEnrollments")
    .where("groupId", "==", q.groupId).where("subjectId", "==", q.subjectId)
    .where("academicYear", "==", q.academicYear).where("semester", "==", q.semester).where("electiveBatch", "==", q.batch).get();
  const snaps = await Promise.all(enrolled.docs.map((d) => college.collection("students").doc(String(d.get("studentId"))).get()));
  return placeInSections(db, collegeId, snaps.filter((s) => s.exists).map((s) => ({ ...(s.data() as StudentRecord), id: s.id })));
}

/** The section each of these students sits in (detained and discontinued students are left out). */
export async function placeInSections(db: Firestore, collegeId: string, list: StudentRecord[]): Promise<BatchRoster> {
  const college = db.collection("colleges").doc(collegeId);
  const students: BatchStudentRow[] = [];
  const sections = new Map<string, BatchSection>();
  const unresolved = new Set<string>();
  const lookups = new Map<string, Promise<FirebaseFirestore.QuerySnapshot>>();
  for (const st of list) {
    if (st.status === "DETAINED" || st.status === "DISCONTINUED") continue;
    if (!st.section) { unresolved.add(st.name); continue; }
    const key = `${st.courseId}|${st.year}|${st.section}`;
    if (!lookups.has(key)) {
      lookups.set(key, college.collection("sections").where("courseId", "==", st.courseId).where("year", "==", st.year).where("name", "==", st.section).get());
    }
    const snap = await lookups.get(key)!;
    const hit = snap.docs.find((d) => [st.department, st.secondaryDepartment].includes(d.get("department"))) ?? snap.docs[0];
    if (!hit) { unresolved.add(`${st.section} (year ${st.year})`); continue; }
    sections.set(hit.id, {
      id: hit.id, department: String(hit.get("department") ?? ""), name: String(hit.get("name") ?? ""),
      courseId: String(hit.get("courseId") ?? ""), courseName: String(hit.get("courseName") ?? ""), year: Number(hit.get("year") ?? 0),
    });
    students.push({ student: st, sectionId: hit.id });
  }
  students.sort((a, b) => compareStudentsForList(a.student, b.student));
  return { students, sections: [...sections.values()], unresolved: [...unresolved] };
}

export const electiveScope = (groupId: string, subjectId: string, academicYear: string) => `${groupId}_${subjectId}_${academicYear}`;

/**
 * Id of a batch's assignment in one section. For electives `groupId` is electiveScope(...); records made before that
 * keep their plain group id.
 */
export const batchAssignmentId = (groupId: string, batch: string, semester: number, sectionId: string) =>
  `elective_${groupId}_s${semester}_${batch}_${sectionId}`;

/** Id of the faculty's ONE teaching-load record for the batch (all its sections together). */
export const batchLoadId = (groupId: string, batch: string, semester: number) => `elective_${groupId}_s${semester}_${batch}_load`;

export interface ElectiveAssignment {
  id: string; subjectId: string; batch: string; semester: number | null; academicYear: string | null; sectionId: string;
  facultyId: string; facultyName: string; courseId?: string; year?: number;
}

/**
 * Every batch record of a group (one per section + the faculty's load row). Two subjects of a group may both have a
 * "B1", and a group is used again the next year, so a batch is one (subject, batch, semester, academic year). Section
 * records saved before they carried the year take it from the batch's load row.
 */
export async function electiveAssignments(db: Firestore, collegeId: string, groupId: string): Promise<ElectiveAssignment[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("teachingAssignments").where("electiveGroupId", "==", groupId).get();
  const byId = new Map(snap.docs.map((d) => [d.id, d.data()]));
  return snap.docs.flatMap((d) => {
    const a = d.data();
    const batch = String(a.electiveBatch ?? "");
    if (!batch) return [];
    const semester: number | null = a.timetableSemester ?? a.semester ?? null;
    const load = semester == null ? undefined : byId.get(batchLoadId(groupId, batch, semester));
    return [{
      id: d.id, batch, semester, subjectId: String(a.subjectId ?? ""), sectionId: String(a.sectionId ?? ""),
      academicYear: a.electiveYear ?? a.academicYear ?? load?.academicYear ?? null,
      facultyId: String(a.facultyId ?? ""), facultyName: String(a.facultyName ?? ""),
      ...(a.courseId ? { courseId: String(a.courseId) } : {}), ...(a.year != null ? { year: Number(a.year) } : {}),
    }];
  });
}

/** A record with no year anywhere (its load row is gone) counts in every year, as before. */
export const inAcademicYear = (a: { academicYear: string | null }, academicYear: string) => !a.academicYear || a.academicYear === academicYear;

/** subjectId -> the batch names that already have a faculty (an assignment) in this term. */
export async function lockedBatches(
  db: Firestore, collegeId: string, groupId: string, semester: number, academicYear: string,
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const a of await electiveAssignments(db, collegeId, groupId)) {
    if (a.semester !== semester || !inAcademicYear(a, academicYear)) continue;
    out.set(a.subjectId, (out.get(a.subjectId) ?? new Set()).add(a.batch));
  }
  return out;
}
