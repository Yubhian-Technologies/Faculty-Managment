import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { loadMenteeAttendance } from "@/lib/mentoring/progress";
import { fetchSectionStudentsCached } from "@/lib/students/sectionRosterCache";
import type { Section, StudentRecord, TeachingAssignment } from "@/types";
import { myClasses } from "./classWatch";
import { STUDENT_SELF_VIEW_CACHE_MS } from "./history";
import type { SubjectAttendanceCategory } from "./subjectCategory";

// A subject faculty's view of ONE student of a class they teach: that student's attendance in EVERY subject this
// semester, so they can tell "absent from everything" from "absent from my class". Server only. The figures are the
// counsellor's / student's own (loadMenteeAttendance); only the access rule is new: the signed-in person must teach that
// subject in that section now (their own timetable, as on the dashboard card), and the student must be on that class's
// list (their lab batch / counselees only, where the class is one).

export interface ClassStudentAttendance {
  student: { name: string; rollNumber: string };
  /** What the figures cover. */
  scope: { label: string; from: string | null; to: string | null };
  /** The class it was opened from. */
  subjectId: string;
  subjects: { subjectId: string; code: string; name: string; held: number; attended: number; percent: number | null; category?: SubjectAttendanceCategory }[];
  total: { held: number; attended: number; percent: number | null };
}

/** null = not the caller's class, or the student is not on its list (the two are not told apart). */
export async function loadClassStudentAttendance(
  db: Firestore,
  collegeId: string,
  uid: string,
  ask: { sectionId: string; subjectId: string; studentId: string },
  now = new Date()
): Promise<ClassStudentAttendance | null> {
  const facultyId = await resolveSlotOwnerId(db, collegeId, uid);
  if (!facultyId) return null;
  const classes = (await myClasses(db, collegeId, facultyId, istDateKey(now)))
    .filter((c) => c.slot.sectionId === ask.sectionId && c.slot.subjectId === ask.subjectId);
  if (classes.length === 0) return null;

  const college = db.collection("colleges").doc(collegeId);
  const sectionSnap = await college.collection("sections").doc(ask.sectionId).get();
  if (!sectionSnap.exists) return null;
  const section = sectionSnap.data() as Section;

  let onList = false;
  for (const { slot, labBatch } of classes) {
    const assignment = slot.assignmentId
      ? ((await college.collection("teachingAssignments").doc(slot.assignmentId).get()).data() as TeachingAssignment | undefined)
      : undefined;
    const roster = await fetchSectionStudentsCached(college, {
      department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId,
      labBatch: labBatch ?? undefined,
      ...(assignment?.counselling === true && assignment.counsellorUid ? { counsellorUid: assignment.counsellorUid } : {}),
    });
    if (roster.some((s) => s.id === ask.studentId)) { onList = true; break; }
  }
  if (!onList) return null;

  const snap = await college.collection("students").doc(ask.studentId).get();
  if (!snap.exists) return null;
  const student = { ...(snap.data() as StudentRecord), id: snap.id };
  const report = await loadMenteeAttendance(db, collegeId, student, null, { cacheMs: STUDENT_SELF_VIEW_CACHE_MS });
  return {
    student: { name: student.name ?? "", rollNumber: student.rollNumber ?? "" },
    scope: report.scope,
    subjectId: ask.subjectId,
    subjects: report.subjects.map(({ subjectId, code, name, held, attended, percent, category }) => ({ subjectId, code, name, held, attended, percent, category })),
    total: report.total,
  };
}
