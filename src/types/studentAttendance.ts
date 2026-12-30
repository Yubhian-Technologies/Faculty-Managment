import type { Timestamp } from "firebase/firestore";

// ─── Student Attendance (Faculty marks present/absent for a class session) ───
// Faculty (PANEL_MEMBER) marks attendance for a section+subject they're
// currently assigned to teach (see teachingAssignments), for one calendar
// date AND one specific published-timetable period. Unlike internalExamMarks
// (one batch per assignment, ever), a session exists per (assignment, date,
// period) — doc id: `${assignmentId}_${date}_${periodNumber}`. Consecutive
// periods for the same assignment on the same day (e.g. Period 1 then
// Period 2 of the same faculty/section/subject) are two independent
// sessions - each is its own fresh roster/marks/submission, never carried
// forward from the other (see /api/college/student-attendance).

// ON_DUTY is never chosen by a faculty member: it is applied by the system for a
// student who is officially away (an approved permission) for that period, and
// is locked against editing. It counts as neither held nor attended - the period
// is simply left out of that student's percentage (see lib/studentAttendance/
// counting.ts). Everything that accepts a mark FROM A CLIENT still allows only
// PRESENT / ABSENT.
export type StudentAttendanceMark = "PRESENT" | "ABSENT" | "ON_DUTY";

export const STUDENT_ATTENDANCE_MARK_LABELS: Record<StudentAttendanceMark, string> = {
  PRESENT: "Present",
  ABSENT: "Absent",
  // Stored as ON_DUTY; for a student it is an approved permission, so that is what is shown.
  ON_DUTY: "Permission",
};

export type StudentAttendanceSessionStatus = "DRAFT" | "SUBMITTED";

export interface StudentAttendanceEntry {
  studentId: string;
  rollNumber: string;
  name: string;
  status: StudentAttendanceMark | null; // null until marked
  /**
   * Set only while status is ON_DUTY (or the entry is locked): what the entry held before the system
   * overlaid it, so revoking the permission can put it back. `null` = it hadn't
   * been marked yet.
   */
  previousStatus?: "PRESENT" | "ABSENT" | null;
  /**
   * An approved Day Scholar gate pass covers this period: the entry is ABSENT (it counts as a missed class) and
   * nobody can change it. Set only by the on-duty overlay; the pass withdrawn before its first period starts leaves
   * no session to unlock, because nothing is ever marked for a period that has not started.
   */
  locked?: "GATE_PASS" | "UNIT" | "EVENT";
  /**
   * With `locked: "UNIT"` (or "EVENT": the event's title, "Event Permission (<title>)", Present once its coordinators mark the student Present / Late): the Functional Unit's name ("Unit Permission (<unit>)"). The period is ABSENT until the unit
   * takes attendance and marks the student Present, then PRESENT - locked either way (lib/functionalUnits/unitWork.ts).
   */
  lockLabel?: string;
  /** The student is detained but still in this section until the Class-Work End: marked as usual, shown with a "Detained" tag. */
  detained?: true;
}

export interface StudentAttendanceSession {
  id: string; // `${assignmentId}_${date}_${periodNumber}`
  collegeId: string;
  department: string;
  // The source teachingAssignments doc — teaching assignments come in two
  // shapes (see TeachingAssignment): course/section-scoped ones carry a real
  // sectionId to resolve the roster from; semester-scoped ones only carry a
  // free-text section name, so sectionId is absent there.
  assignmentId: string;
  sectionId?: string;
  sectionName: string;
  year?: number;
  // Whichever of TeachingAssignment's own semester fields applies to the
  // source assignment - `timetableSemester` for a course/section-scoped one,
  // `semester` directly for the legacy semester-scoped shape (see
  // /api/college/student-attendance POST, which resolves and stamps this).
  // Absent on a session created before this field started being stamped, or
  // when the source assignment's course-year has no semesters configured at
  // all - null-tolerant everywhere it's filtered on (matchesCurrentSemester),
  // same convention as TimetableSlot.semester/TeachingAssignment.timetableSemester.
  semester?: number;
  // The college's academic year ("2026-27") this session was created in. A
  // Section is a year-slot a new cohort occupies each year, so without this a
  // report on the section after a promotion mixed the previous cohort's sessions
  // in (audit F-24). Absent on a session created before it existed - readers
  // then place it by its `date` (lib/studentAttendance/academicYearWindow.ts).
  academicYear?: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  facultyId: string;
  facultyName: string;
  date: string; // "YYYY-MM-DD"
  // The published TimetableSlot's period number this session was created
  // for - set once at creation from the active period, never faculty-edited.
  // Absent on sessions created before this field existed.
  periodNumber?: number;
  // The period's own TimetableSlot.labBatch, when this is one half of a
  // split lab period - set once at creation, never faculty-edited. When set,
  // `entries` only ever held the roster of students carrying the matching
  // StudentRecord.labBatch (see sectionRoster.ts) - absent for an ordinary
  // (non-split) period, whose roster is the whole section as before.
  labBatch?: string;
  /** A Counselling period: the roster is only the students whose counsellor is `counsellorUid` (the one who marks it). */
  counselling?: boolean;
  counsellorUid?: string;
  /**
   * A CRT session (lib/crt): taken by the CRT marker in the same period as the regular subject. It never counts on its
   * own. With `mirrorsToAssignmentId` its marks were copied onto the subject's session (`mirroredFrom` there), which is
   * what the subject's attendance reads; without it, it is a record of CRT only.
   */
  crt?: boolean;
  mirrorsToAssignmentId?: string;
  /** On the SUBJECT's session: the CRT session its entries were copied from. */
  mirroredFrom?: string;
  status: StudentAttendanceSessionStatus;
  entries: StudentAttendanceEntry[];
  totalStudents: number;
  presentCount: number;
  classNotes: string; // "Record of the Class Work" - what the faculty covered in this class session
  /** Syllabus unit(s) this class worked on (picked beside the Record of the Class Work). Absent on every session marked before it existed. */
  unitsCovered?: { no: number; title: string }[];

  // Set only when this session was created/completed through the
  // Department Office correction flow (see /api/college/student-attendance/
  // office-correction) rather than the faculty's own live period-window
  // submission - i.e. the faculty didn't post within class hours, so an
  // HOD/DEPARTMENT_OFFICE login (DEPARTMENT_OFFICE normalizes to "HOD" for
  // auth - see UserRole's own doc-comment) posted or finished it afterward.
  // Absent (not "FACULTY") on every normal session - the common case.
  postedBy?: "OFFICE";
  correctedByUid?: string;
  correctedByName?: string;
  correctionReason?: string; // required by the office-correction route - why the faculty didn't post it themselves
  /** Last corrected by the College Admin / Principal (office correction, any department) - "Updated by <name> (Admin)". */
  adminUpdated?: { byUid: string; byName: string; at: unknown };
  // Set only on a session created by the College Office's past-attendance import (student-attendance/
  // past-import): the whole day's P/A applied to this period. Lets one import be found again.
  importRunId?: string;

  // Set only when `facultyId`/`facultyName` above are the COVERING faculty,
  // not the one this class was originally assigned to - i.e. posted by an
  // approved leave substitute (see resolveSubstituteSlotsForDate) rather
  // than the assignment's own facultyId. Absent on every ordinary session.
  substituteForFacultyId?: string;
  substituteForFacultyName?: string;
  /** A leave substitute in a section they don't teach: attendance only, no Record of the Class Work needed. */
  attendanceOnly?: boolean;
  /** Taken over through "Adjust / Swap a Class": whose period it was and what they would have taught. */
  classAdjustment?: { adjustmentId: string; fromFacultyId: string; fromFacultyName: string; fromSubjectName: string };
  /** Marked by an earlier faculty of this assignment, moved to the current one by Replace Faculty (the first marker is kept). */
  replacedFaculty?: { facultyId: string; facultyName: string };

  submittedAt?: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;

  // Marked on the faculty's phone with no internet and sent when the connection came back (the Mark Attendance
  // offline queue). `markedAt` = the phone's own time when they pressed Submit (as reported - a phone clock can be
  // wrong), `syncedAt` = when the server received it. Accepted the same day only; shown to the HOD as "Marked offline".
  markedOffline?: { markedAt: string; syncedAt: string } | null;
  // Late Marking (lib/studentAttendance/lateMark.ts): posted by the faculty after the period's posting window
  // closed, within the college's Late Marking days, with a reason. `openedAt` / `submittedAt` = ISO times;
  // `notCheckedIn` = they had no self check-in that day (shown to the HOD).
  lateMark?: { reason: string; openedAt: string; submittedAt?: string; notCheckedIn?: boolean } | null;
}

// ─── Lab attendance allocation ───
// An HOD / Sub-HOD / Timetable Incharge opens a lab assignment's student
// attendance for its own faculty on chosen date ranges, outside the normal
// "today, inside the period window" rule (see lib/studentAttendance/
// labAllocation.ts). One doc per teaching assignment - doc id IS the
// assignmentId - so setting it again replaces the ranges.
export interface LabAttendanceDateRange {
  from: string; // "YYYY-MM-DD", inclusive
  to: string;   // "YYYY-MM-DD", inclusive
}

export interface LabAttendanceAllocation {
  id: string; // = assignmentId
  collegeId: string;
  assignmentId: string;
  // The assignment's own faculty (facultyMembers doc id) - the one who may mark.
  facultyId: string;
  facultyName: string;
  department: string;
  courseId: string;
  courseName: string;
  year: number;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  ranges: LabAttendanceDateRange[];
  allocatedBy: string;
  allocatedByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
