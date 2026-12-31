// Which subjects an exam fee notification covers, and which of them one student may pay for.
//   Regular        the semester's curriculum that is also on the section's timetable for that semester
//                  (timetableSubjects.ts; electives narrowed to what the student takes, where known)
//   Supplementary  the subjects the student has not passed, from published results
//   Revaluation    the subjects of the student's published result in the exam being revalued
import { electiveKindOf } from "@/lib/openElectives/groupRules";
import { compareSubjects } from "@/lib/subjects/subjectOrder";
import type { Firestore } from "firebase-admin/firestore";
import { loadLiveSemesterSubjects } from "@/lib/mentoring/semesterSnapshot";
import { loadPublishedSittings, finalSubjectsOfSemester } from "@/lib/examResults/studentSittings";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { batchesCol, recordsCol } from "@/lib/examResults/store";
import type { ExamFeeNotification, ExamFeeSubject, ExamResultRecord, StudentRecord } from "@/types";
import type { StudentResultSitting } from "@/lib/examResults/studentResults";
import { sectionTimetableSubjectIds } from "./timetableSubjects";

export type FeeStudent = StudentRecord & { id: string };
type ClassOf = Pick<ExamFeeNotification, "courseIds" | "courseName" | "branches" | "regulation" | "year" | "semester" | "examType" | "target" | "courseKey">;

export const branchOf = (s: Pick<StudentRecord, "department" | "secondaryDepartment">) => s.secondaryDepartment || s.department || "";

const inProgramme = (n: ClassOf, s: FeeStudent) =>
  (!!s.courseId && n.courseIds.includes(s.courseId)) || (!!s.course && s.course === n.courseName);

/** The student's course, branch and regulation fit the notification (year and status are judged per exam type). */
export const inClass = (n: ClassOf, s: FeeStudent) =>
  inProgramme(n, s) &&
  (n.branches.length === 0 || n.branches.includes(branchOf(s))) &&
  (!n.regulation || !s.regulation || s.regulation === n.regulation);

export const takesRegular = (n: ClassOf, s: FeeStudent) =>
  (!s.status || s.status === "REGULAR") && Number(s.year) === n.year && inClass(n, s);

/** The sittings of this semester and regulation that a supplementary / revaluation looks at. */
const relevant = (n: ClassOf, sittings: (StudentResultSitting & { regulation?: string })[]) =>
  sittings.filter((x) => x.semester === n.semester && (!n.regulation || !x.regulation || x.regulation === n.regulation));

function fromResults(n: ClassOf, sittings: (StudentResultSitting & { regulation?: string })[]) {
  if (n.examType === "SUPPLEMENTARY") return finalSubjectsOfSemester(relevant(n, sittings), n.semester).filter((s) => !s.isPass);
  return relevant(n, sittings)
    .filter((x) => x.examType === n.target?.examType && x.examHeld === n.target?.examHeld)
    .flatMap((x) => x.subjects)
    .filter((s) => s.credits > 0);
}

/** The subject ids of the notification this student may pay for (before the Exam Cell's additions). */
export async function eligibleSubjectIds(db: Firestore, collegeId: string, n: ExamFeeNotification, s: FeeStudent): Promise<Set<string>> {
  if (s.status === "DISCONTINUED") return new Set();
  const offered = new Map(n.subjects.map((x) => [x.subjectId, x]));
  if (n.examType !== "REGULAR") {
    if (!inClass(n, s)) return new Set();
    return new Set(fromResults(n, await loadPublishedSittings(db, collegeId, s.id)).map((x) => x.subjectId).filter((id) => offered.has(id)));
  }
  if (!takesRegular(n, s)) return new Set();
  const live = await loadLiveSemesterSubjects(db, collegeId, s, n.year, n.semester);
  let mine = live.subjects.map((x) => offered.get(x.subjectId)).filter((x): x is ExamFeeSubject => !!x);
  // Only what the section was taught: in the curriculum AND on its timetable for that semester (timetableSubjects.ts).
  // No timetable known for it = the curriculum as before.
  const onTimetable = await sectionTimetableSubjectIds(db, collegeId, s, n.year, n.semester);
  if (onTimetable) mine = mine.filter((x) => onTimetable.has(x.subjectId));
  const college = db.collection("colleges").doc(collegeId);
  // Open electives: the ones the student enrolled in, when an enrolment exists.
  if (mine.some((x) => x.elective === "OPEN")) {
    const snap = await college.collection("openElectiveEnrollments").where("studentId", "==", s.id).where("semester", "==", n.semester).get();
    // Honors / Minor enrolments share the collection and are not elective choices.
    const chosen = new Set(snap.docs.filter((d) => !d.get("programme")).map((d) => String(d.get("subjectId"))));
    if (chosen.size) mine = mine.filter((x) => x.elective !== "OPEN" || chosen.has(x.subjectId));
  }
  // Professional electives: the ones their section is taught, when that is recorded.
  if (mine.some((x) => x.elective === "PROFESSIONAL")) {
    const section = await findCurrentSectionDoc(db, collegeId, s);
    if (section) {
      const snap = await college.collection("teachingAssignments").where("sectionId", "==", section.id).get();
      const taught = new Set(snap.docs.filter((d) => d.get("isPast") !== true).map((d) => String(d.get("subjectId"))));
      if (mine.some((x) => x.elective === "PROFESSIONAL" && taught.has(x.subjectId))) {
        mine = mine.filter((x) => x.elective !== "PROFESSIONAL" || taught.has(x.subjectId));
      }
    }
  }
  return new Set(mine.map((x) => x.subjectId));
}

type Found = { subjectId: string; code: string; name: string; branch: string };

/** Published result records of the notification's course and semester, grouped by student. */
async function resultsByStudent(db: Firestore, collegeId: string, n: ClassOf) {
  const snap = await recordsCol(db, collegeId).where("courseKey", "==", n.courseKey).where("semester", "==", n.semester).get();
  const records = snap.docs.map((d) => d.data() as ExamResultRecord).filter((r) => r.status === "PUBLISHED");
  const ids = [...new Set(records.map((r) => r.batchId))];
  const batches = ids.length ? await db.getAll(...ids.map((id) => batchesCol(db, collegeId).doc(id))) : [];
  const published = new Set(batches.filter((b) => b.data()?.status === "PUBLISHED").map((b) => b.id));
  const out = new Map<string, ExamResultRecord[]>();
  for (const r of records) if (published.has(r.batchId)) out.set(r.studentId, [...(out.get(r.studentId) ?? []), r]);
  return out;
}

const sittingsOf = (records: ExamResultRecord[]) => records.map((r) => ({
  semester: r.semester, year: r.year, academicYear: r.academicYear, examHeld: r.examHeld, examType: r.examType, batchId: r.batchId,
  ...(r.revaluationOf ? { revaluationOf: r.revaluationOf } : {}),
  ...(r.revaluesBatchId ? { revaluesBatchId: r.revaluesBatchId } : {}),
  regulation: r.regulation ?? "", at: 0, subjects: r.subjects ?? [],
}));

async function yearStudents(db: Firestore, collegeId: string, n: ClassOf): Promise<FeeStudent[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("year", "==", n.year).get();
  return snap.docs.map((d) => ({ ...(d.data() as StudentRecord), id: d.id })).filter((s) => takesRegular(n, s));
}

/** Everyone the notification is for (notifications on publish, the not-yet-paid list). */
export async function eligibleStudents(db: Firestore, collegeId: string, n: ClassOf): Promise<FeeStudent[]> {
  if (n.examType === "REGULAR") return yearStudents(db, collegeId, n);
  const byStudent = await resultsByStudent(db, collegeId, n);
  const ids = [...byStudent].filter(([, r]) => fromResults(n, sittingsOf(r)).length > 0).map(([id]) => id);
  if (!ids.length) return [];
  const col = db.collection("colleges").doc(collegeId).collection("students");
  const docs = await db.getAll(...ids.map((id) => col.doc(id)));
  return docs.filter((d) => d.exists).map((d) => ({ ...(d.data() as StudentRecord), id: d.id }))
    .filter((s) => s.status !== "DISCONTINUED" && inClass(n, s));
}

async function foundSubjects(db: Firestore, collegeId: string, n: ClassOf): Promise<Found[]> {
  if (n.examType !== "REGULAR") {
    const byStudent = await resultsByStudent(db, collegeId, n);
    return [...byStudent.values()].flatMap((records) => {
      const branch = records[0].department;
      if (n.branches.length && !n.branches.includes(branch)) return [];
      return fromResults(n, sittingsOf(records)).map((s) => ({ subjectId: s.subjectId, code: s.subjectCode, name: s.subjectName, branch }));
    });
  }
  // One curriculum read per distinct class of students (branch + course + regulation / batch).
  const classes = new Map<string, FeeStudent>();
  for (const s of await yearStudents(db, collegeId, n)) {
    classes.set([s.department, s.secondaryDepartment ?? "", s.courseId ?? "", s.regulation ?? "", s.batch ?? ""].join("|"), s);
  }
  const out: Found[] = [];
  for (const s of classes.values()) {
    const live = await loadLiveSemesterSubjects(db, collegeId, s, n.year, n.semester);
    out.push(...live.subjects.map((x) => ({ subjectId: x.subjectId, code: x.code, name: x.name, branch: branchOf(s) })));
  }
  return out;
}

/** The notification's subject list, keeping the fees already entered and every subject someone paid for. */
export async function notificationSubjects(
  db: Firestore, collegeId: string, n: ClassOf, previous: ExamFeeSubject[] = [], paidIds: string[] = [],
): Promise<ExamFeeSubject[]> {
  const byId = new Map<string, { code: string; name: string; branches: Set<string> }>();
  for (const f of await foundSubjects(db, collegeId, n)) {
    const cur = byId.get(f.subjectId) ?? { code: f.code, name: f.name, branches: new Set<string>() };
    if (f.branch) cur.branches.add(f.branch);
    byId.set(f.subjectId, cur);
  }
  const col = db.collection("colleges").doc(collegeId).collection("subjects");
  const masters = byId.size ? await db.getAll(...[...byId.keys()].map((id) => col.doc(id))) : [];
  const category = new Map(masters.map((m) => [m.id, String(m.data()?.category ?? "")]));
  const before = new Map(previous.map((s) => [s.subjectId, s]));
  const out: ExamFeeSubject[] = [...byId].map(([subjectId, s]) => {
    const old = before.get(subjectId);
    const kind = electiveKindOf(category.get(subjectId));
    const elective = kind === "PEC" ? "PROFESSIONAL" as const : kind === "OEC" ? "OPEN" as const : undefined;
    return {
      subjectId, code: s.code, name: s.name, fee: old?.fee ?? 0, offered: old?.offered ?? true,
      branches: [...s.branches].sort(), ...(elective ? { elective } : {}),
    };
  });
  for (const old of previous) if (paidIds.includes(old.subjectId) && !byId.has(old.subjectId)) out.push(old);
  return out.sort(compareSubjects);
}
