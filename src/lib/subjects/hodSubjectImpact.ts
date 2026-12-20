import type { Firestore } from "firebase-admin/firestore";
import { findAssignmentHistory } from "@/lib/teaching/deleteAssignment";
import { teachingAssignmentUsesInstance } from "@/lib/subjects/services/SubjectInstanceService";
import type { Course, Department, SubjectSemesterAssignment, TeachingAssignment } from "@/types";

// What removing one subject from ONE department's semester would touch (HOD > Subjects > Remove).
//
// The subject itself (the master) is shared by every department, so only the department's semester copy, its
// teaching assignments and their timetable periods are ever removed. Attendance, marks, question banks,
// outcomes, syllabus and results stay with the subject: they are listed here so the HOD sees them, and any
// teaching assignment that already has attendance or marks blocks the removal (nothing that was taught is deleted).

export interface ImpactAssignment {
  id: string;
  facultyName: string;
  sectionName: string;
  year: number | null;
  timetablePeriods: number;
  attendanceRecords: number;
  hasAttendance: boolean;
  hasMarks: boolean;
}

export interface SubjectImpact {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  departmentId: string;
  departmentName: string;
  semester: number;
  year: number | null;
  assignments: ImpactAssignment[];
  totals: { assignments: number; timetablePeriods: number; attendanceRecords: number; assignmentsWithMarks: number };
  /** Subject-level records kept with the subject whatever happens here. */
  kept: { questionBanks: number; outcomes: number; hasSyllabus: boolean; internalMarkSheets: number };
  /** Other departments' semesters that use the same subject (unaffected). */
  otherPlacements: { departmentName: string; semester: number }[];
  /** Plain-language reasons the removal is refused; empty = removable (after the HOD confirms). */
  blockers: string[];
}

const col = (db: Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);

async function countWhere(db: Firestore, collegeId: string, name: string, field: string, value: string): Promise<number> {
  return (await col(db, collegeId, name).where(field, "==", value).count().get()).data().count;
}

/** The live teaching assignments that rely on this department's semester copy of the subject. */
export async function liveAssignmentsForInstance(
  db: Firestore,
  collegeId: string,
  subjectId: string,
  departmentId: string,
  semester: number,
  year: number | undefined,
): Promise<(TeachingAssignment & { id: string })[]> {
  const [assignmentsSnap, deptsSnap] = await Promise.all([
    col(db, collegeId, "teachingAssignments").where("subjectId", "==", subjectId).get(),
    col(db, collegeId, "departments").get(),
  ]);
  const live = assignmentsSnap.docs
    .map((d) => ({ ...(d.data() as TeachingAssignment), id: d.id }))
    .filter((a) => !a.isPast);
  if (live.length === 0) return [];
  const departments = deptsSnap.docs.map((d) => ({ ...(d.data() as Department), id: d.id }));
  const courseIds = Array.from(new Set(live.map((a) => a.courseId).filter((c): c is string => !!c)));
  const courseSnaps = courseIds.length > 0 ? await db.getAll(...courseIds.map((c) => col(db, collegeId, "courses").doc(c))) : [];
  const coursesById = new Map(courseSnaps.filter((c) => c.exists).map((c) => [c.id, c.data() as Course]));
  return live.filter((a) => teachingAssignmentUsesInstance(a, { departmentId, semester, year }, departments, coursesById));
}

export async function loadSubjectImpact(
  db: Firestore,
  collegeId: string,
  subjectId: string,
  departmentId: string,
  semester: number,
): Promise<SubjectImpact | null> {
  const instanceSnap = await col(db, collegeId, "subjectSemesterAssignments").doc(`${subjectId}_${departmentId}_${semester}`).get();
  if (!instanceSnap.exists) return null;
  const instance = instanceSnap.data() as SubjectSemesterAssignment;
  const year = instance.year ?? undefined;

  const [live, allInstances] = await Promise.all([
    liveAssignmentsForInstance(db, collegeId, subjectId, departmentId, semester, year),
    col(db, collegeId, "subjectSemesterAssignments").where("subjectId", "==", subjectId).get(),
  ]);
  const ids = live.map((a) => a.id);

  const perAssignment = await Promise.all(
    live.map(async (a) => {
      const [history, periods, attendance] = await Promise.all([
        findAssignmentHistory(db, collegeId, [a.id]),
        countWhere(db, collegeId, "timetableSlots", "assignmentId", a.id),
        countWhere(db, collegeId, "studentAttendance", "assignmentId", a.id),
      ]);
      return {
        id: a.id,
        facultyName: a.facultyName ?? "",
        sectionName: a.sectionName ?? a.department ?? "",
        year: a.year ?? null,
        timetablePeriods: periods,
        attendanceRecords: attendance,
        hasAttendance: history.attendance,
        hasMarks: history.marks,
      } satisfies ImpactAssignment;
    }),
  );

  const [questionBanks, outcomes, syllabus, internalMarkSheets] = await Promise.all([
    countWhere(db, collegeId, "midQuestionBanks", "subjectId", subjectId),
    countWhere(db, collegeId, "subjectOutcomes", "subjectId", subjectId),
    col(db, collegeId, "subjectSyllabus").doc(subjectId).get(),
    // A marks batch's doc id IS the assignment id.
    ids.length > 0 ? db.getAll(...ids.map((id) => col(db, collegeId, "internalExamMarks").doc(id))).then((s) => s.filter((d) => d.exists).length) : 0,
  ]);

  const deptSnap = await col(db, collegeId, "departments").doc(departmentId).get();
  const otherPlacements = allInstances.docs
    .map((d) => d.data() as SubjectSemesterAssignment)
    .filter((i) => i.isActive !== false && !(i.departmentId === departmentId && i.semester === semester))
    .map((i) => ({ departmentName: i.departmentName ?? "", semester: i.semester }));

  const withHistory = perAssignment.filter((a) => a.hasAttendance || a.hasMarks);
  const blockers = withHistory.length > 0
    ? [`${withHistory.length} teaching assignment${withHistory.length === 1 ? " has" : "s have"} attendance or marks, which are kept as the semester's history. Remove this subject after the semester ends, or ask Academics.`]
    : [];

  return {
    subjectId,
    subjectCode: instance.subjectCode ?? "",
    subjectName: instance.subjectName ?? "",
    departmentId,
    departmentName: instance.departmentName ?? (deptSnap.data() as { name?: string } | undefined)?.name ?? "",
    semester,
    year: year ?? null,
    assignments: perAssignment,
    totals: {
      assignments: perAssignment.length,
      timetablePeriods: perAssignment.reduce((n, a) => n + a.timetablePeriods, 0),
      attendanceRecords: perAssignment.reduce((n, a) => n + a.attendanceRecords, 0),
      assignmentsWithMarks: perAssignment.filter((a) => a.hasMarks).length,
    },
    kept: { questionBanks, outcomes, hasSyllabus: syllabus.exists, internalMarkSheets },
    otherPlacements,
    blockers,
  };
}
