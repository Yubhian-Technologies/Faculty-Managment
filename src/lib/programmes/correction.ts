import type { Firestore } from "firebase-admin/firestore";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { departmentOfficeBlocked, facultyWindowClosed, FACULTY_WINDOW_OPEN_MESSAGE, OFFICE_ATTENDANCE_DENIED_MESSAGE } from "@/lib/attendance/officeCorrectionAccess";
import { isStudentAttendanceEditOpen, STUDENT_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/studentAttendance/editWindow";
import { applyOnDutyToEntries, loadOnDutyDay, mergeMarkUpdates } from "@/lib/studentAttendance/onDuty";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { getNoClassReason, getTimetableDay } from "@/lib/studentAttendance/classDay";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { istDateFromParts } from "@/lib/attendance/istTime";
import type { StudentAttendanceEntry, StudentRecord } from "@/types";
import { batchPlans, classRef, classRoster, college, type ProgrammeBatchPlan, type ProgrammeClassDoc, type ProgrammeTerm } from "./server";
import { programmeAttendanceId, PROGRAMME_ATTENDANCE, PROGRAMME_BATCH, programmeBatchLabel } from "./rules";

// Attendance correction of a Honors / Minor period by the HOD of the offering department or the Principal, with the
// same rules as a regular class: only once the period has ended, inside the edit window, with a reason. A period nobody
// posted can be posted here too.

export type Corrector = { collegeId: string; uid: string; role: string; realRole?: string };

/** Why this person may not correct classes of this department (null = they may). */
export async function correctionRefusal(db: Firestore, session: Corrector, klass: Pick<ProgrammeClassDoc, "department" | "year">): Promise<string | null> {
  if (session.role === "PRINCIPAL") return null;
  const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
  if (!(await auth.canEnroll({ department: klass.department, year: klass.year } as StudentRecord))) return "That class is not in your department.";
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
  if (await departmentOfficeBlocked(db, session.collegeId, session, scope.ownDepartmentNames)) return OFFICE_ATTENDANCE_DENIED_MESSAGE;
  return null;
}

const DAY_BY_JS_DAY = [undefined, "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

interface Saved { status?: string; entries?: StudentAttendanceEntry[]; classNotes?: string; updatedAt?: { toMillis(): number } }

/** One period of a class as it can be corrected: the saved list, or (nobody posted it) today's opted students. */
export async function loadCorrection(
  db: Firestore, session: Corrector, classId: string, term: ProgrammeTerm, date: string, periodNumber: number, now: Date = new Date(),
  batch: string = PROGRAMME_BATCH,
): Promise<{ error: string; status: number } | {
  klass: ProgrammeClassDoc; plan: ProgrammeBatchPlan; batch: string; ref: FirebaseFirestore.DocumentReference; saved: Saved | null; entries: StudentAttendanceEntry[];
}> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(periodNumber) || periodNumber < 1) return { error: "Select the date and the period.", status: 400 };
  const klass = (await classRef(db, session.collegeId, classId, term).get()).data() as ProgrammeClassDoc | undefined;
  if (!klass) return { error: "Class not found. It may have been deleted.", status: 404 };
  const refusal = await correctionRefusal(db, session, klass);
  if (refusal) return { error: refusal, status: 403 };
  const plan = batchPlans(klass)[batch];
  if (!plan) return { error: `${programmeBatchLabel(batch)} not found. It may have been removed.`, status: 404 };

  const ref = college(db, session.collegeId).collection(PROGRAMME_ATTENDANCE)
    .doc(programmeAttendanceId(classId, term.academicYear, term.semester, date, periodNumber, batch));
  const saved = ((await ref.get()).data() as Saved | undefined) ?? null;
  const [y, m, d] = date.split("-").map(Number);
  const weekday = DAY_BY_JS_DAY[new Date(y, m - 1, d).getDay()] ?? await getTimetableDay(db, session.collegeId, date);
  const periods = plan.periods ?? [];
  const period = periods.find((p) => p.day === weekday && p.periodNumber === periodNumber);
  if (!saved) {
    if (!period) return { error: "This class has no such period on that day.", status: 400 };
    const closed = await getNoClassReason(db, session.collegeId, date);
    if (closed) return { error: `No classes that day - ${closed}.`, status: 400 };
    if ((await resolveAcademicYearForDate(db, session.collegeId, date, now)) !== term.academicYear) return { error: "That date is not in this class's academic year.", status: 400 };
  }
  const endTime = period?.endTime ?? periods.find((p) => p.periodNumber === periodNumber)?.endTime;
  if (!facultyWindowClosed(date, endTime, now)) return { error: FACULTY_WINDOW_OPEN_MESSAGE, status: 403 };

  const roster = await classRoster(db, session.collegeId, { classId, subjectId: klass.subjectId }, term, batch);
  const section = roster.sections[0];
  if (!(await isStudentAttendanceEditOpen(db, session.collegeId, { sectionId: section?.id, year: klass.year }, istDateFromParts(y, m, d), now))) {
    return { error: STUDENT_EDIT_WINDOW_CLOSED_MESSAGE, status: 403 };
  }

  let entries = saved?.entries;
  if (!entries) {
    const students = roster.students.filter((r) => joinedBy(r.student, date))
      .map((r) => ({ studentId: r.student.id, rollNumber: r.student.rollNumber ?? "", name: r.student.name, status: null }))
      .sort(compareStudentsForList);
    if (students.length === 0) return { error: "No students are in this class.", status: 400 };
    entries = applyOnDutyToEntries(students, await loadOnDutyDay(db, session.collegeId, date), periodNumber);
  }
  return { klass, plan, batch, ref, saved, entries };
}

/** The marks an editor may set: everyone else is fixed by On Duty, a permission or a gate pass. */
export function editableIds(entries: StudentAttendanceEntry[]): Set<string> {
  const probe = mergeMarkUpdates(entries, new Map(entries.map((e) => [e.studentId, null])));
  return new Set(entries.filter((e, i) => probe[i] !== e).map((e) => e.studentId));
}
