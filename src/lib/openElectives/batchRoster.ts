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

/** Id of a batch's assignment in one section. */
export const batchAssignmentId = (groupId: string, batch: string, semester: number, sectionId: string) =>
  `elective_${groupId}_s${semester}_${batch}_${sectionId}`;

/** Id of the faculty's ONE teaching-load record for the batch (all its sections together). */
export const batchLoadId = (groupId: string, batch: string, semester: number) => `elective_${groupId}_s${semester}_${batch}_load`;

/** Batch labels of the group that already have a faculty (an assignment) in this semester. */
export async function lockedBatches(db: Firestore, collegeId: string, groupId: string, semester: number): Promise<Set<string>> {
  const snap = await db.collection("colleges").doc(collegeId).collection("teachingAssignments").where("electiveGroupId", "==", groupId).get();
  return new Set(snap.docs
    .filter((d) => (d.get("timetableSemester") ?? d.get("semester")) === semester && d.get("electiveBatch"))
    .map((d) => String(d.get("electiveBatch"))));
}
