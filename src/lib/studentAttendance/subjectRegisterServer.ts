import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { resolveExamConfigForBatch } from "@/lib/exams/internalExamMarks";
import type { Assessment } from "@/lib/studentAttendance/subjectRegisterBook";
import type { InternalExamMarksBatch, TeachingAssignment } from "@/types";

// What the Subject Attendance Register prints besides the attendance: the header (faculty, course, academic year,
// semester) from the teaching assignment, and the Assessment page's internal marks.
//
// Marks: the internal-marks sheet of this teaching assignment (`internalExamMarks/{assignmentId}`, one per faculty +
// section + subject). Its components (names, maxima) come from the Exam Cell's configuration, so the columns show even
// before marks are entered; a mark is printed only once the sheet is SUBMITTED, or for a component the Exam Cell itself
// entered and locked (the same rule the counselling view uses). Anything unreadable leaves the columns blank - the
// register itself never fails on it. Reads: 2 documents + the configuration (1-2).

export interface RegisterMeta {
  facultyName: string;
  courseName: string;
  year: number | null;
  semester: number | null;
  academicYear: string;
}

export async function loadRegisterExtras(
  db: Firestore,
  collegeRef: DocumentReference,
  args: { assignmentId: string; subjectId: string; courseId?: string | null; year?: number | null },
): Promise<{ meta: RegisterMeta; assessment: Assessment | null }> {
  const [aSnap, bSnap] = await Promise.all([
    collegeRef.collection("teachingAssignments").doc(args.assignmentId).get(),
    collegeRef.collection("internalExamMarks").doc(args.assignmentId).get(),
  ]);
  const a = (aSnap.exists ? aSnap.data() : {}) as Partial<TeachingAssignment>;
  const batch = bSnap.exists ? ({ id: bSnap.id, ...bSnap.data() } as InternalExamMarksBatch) : null;
  const year = a.year ?? batch?.year ?? args.year ?? null;
  const courseId = a.courseId ?? batch?.courseId ?? args.courseId ?? null;
  const meta: RegisterMeta = {
    facultyName: a.facultyName ?? batch?.facultyName ?? "",
    courseName: a.courseName ?? batch?.courseName ?? "",
    year,
    semester: typeof a.timetableSemester === "number" ? a.timetableSemester : null,
    academicYear: a.assignmentAcademicYear ?? "",
  };

  let assessment: Assessment | null = null;
  try {
    const resolved = await resolveExamConfigForBatch(db, collegeRef, {
      assignmentId: args.assignmentId, subjectId: args.subjectId, courseId: courseId ?? undefined, year: year ?? undefined,
    });
    const components = [...(resolved?.config.components ?? [])].filter((c) => c.isActive).sort((x, y) => x.order - y.order);
    const locks = (batch as { examCellLocks?: Record<string, unknown> } | null)?.examCellLocks ?? {};
    const shows = (cid: string) => batch?.status === "SUBMITTED" || !!locks[cid];
    const marks: Assessment["marks"] = {};
    for (const e of batch?.entries ?? []) {
      const mine: Record<string, number | null> = {};
      for (const c of components) {
        const v = e.componentMarks?.[c.id];
        mine[c.id] = shows(c.id) && typeof v === "number" ? v : null;
      }
      marks[e.studentId] = mine;
    }
    assessment = components.length > 0
      ? { components: components.map((c) => ({ id: c.id, name: c.name, maxMarks: typeof c.maxMarks === "number" ? c.maxMarks : null })), marks }
      : null;
  } catch (err) {
    console.error("[subjectRegister assessment]", err);
  }
  return { meta, assessment };
}
