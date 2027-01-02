// Honors / Minor classes on the ordinary Mark Attendance screen. The class is one row and one sheet (its students come
// from several sections), opened by POST student-attendance, saved by PATCH student-attendance/[id], listed by
// today-periods and Missed Classes like any class. It is stored in `programmeAttendance`, NEVER in `studentAttendance`,
// so no regular percentage reads it. No DRAFT is written: every reader of that collection counts what it finds as held.
import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import type { Firestore } from "firebase-admin/firestore";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { checkFacultyPeriodWindow, periodWindowMessage, UNAVAILABLE_MESSAGES, type UnavailableReason } from "@/lib/timetable/currentPeriod";
import { checkMarkGate } from "@/lib/attendance/checkInRuleServer";
import { substituteDay } from "@/lib/leave/substituteTeaching";
import { checkLatePeriod, classHodUids } from "@/lib/studentAttendance/lateMarkServer";
import { offlineStamp, type OfflineMark } from "@/lib/studentAttendance/offlineMark";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { applyOnDutyToEntries, loadOnDutyDay, mergeMarkUpdates, presentCountOf } from "@/lib/studentAttendance/onDuty";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import { fetchSectionStudentsCached } from "@/lib/students/sectionRosterCache";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { notify, notifyRole } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import type { FacultyMember, StudentAttendanceEntry, StudentAttendanceSession, StudentRecord } from "@/types";
import { classEnrollments, classRef, college, type ProgrammeClassDoc, type ProgrammeTerm } from "./server";
import { cleanProgrammeBatch, programmeAttendanceId, programmeBatchLabel, programmeKindOf, PROGRAMME_ATTENDANCE, PROGRAMME_BATCH, PROGRAMME_LABELS } from "./rules";

export type ProgrammeActor = { collegeId: string; uid: string; role: string };
type Refusal = { error: string; status: number; code?: string };

type SectionAssignment = {
  id: string; sectionId: string; sectionName: string; department: string; year: number; courseId: string; courseName?: string;
  subjectId: string; subjectName: string; subjectCode: string; facultyName: string; timetableSemester?: number; programme?: string; electiveBatch?: string;
};
// A class split into batches: each batch has its own faculty, periods, students and sheet (batch "1" is the whole class when not split).
const inBatch = (a: { electiveBatch?: string }, batch: string) => cleanProgrammeBatch(a.electiveBatch) === batch;

const ID_RE = /^(prog_.+?)__(.+?)__s(\d+)_(\d{4}-\d{2}-\d{2})_(\d+)(?:_b(\d+))?$/;

/** The parts of a `programmeAttendance` doc id; null for any other attendance session id. */
export function parseProgrammeSessionId(id: string) {
  const m = ID_RE.exec(id);
  return m ? { classId: m[1], academicYear: m[2], semester: Number(m[3]), date: m[4], periodNumber: Number(m[5]), batch: cleanProgrammeBatch(m[6]) } : null;
}

const labelOf = (programme: unknown) => {
  const kind = programmeKindOf(programme);
  return kind ? PROGRAMME_LABELS[kind] : "";
};

/** The class's opted students across its sections' assignments, as of `date` (joining date applied). */
async function programmeStudents(db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm, assignments: SectionAssignment[], date: string, batch: string = PROGRAMME_BATCH) {
  const collegeRef = college(db, collegeId);
  const opted = new Set((await classEnrollments(db, collegeId, classId, term)).docs.filter((d) => cleanProgrammeBatch(d.get("electiveBatch")) === batch).map((d) => String(d.get("studentId"))));
  const students: StudentRecord[] = [];
  for (const a of assignments) {
    const roster = await fetchSectionStudentsCached(collegeRef, { department: a.department, sectionName: a.sectionName, year: a.year, courseId: a.courseId });
    students.push(...(roster as StudentRecord[]).filter((s) => opted.has(s.id) && joinedBy(s, date)));
  }
  return sortStudentsForList(students);
}

const blankEntries = (students: StudentRecord[]) =>
  students.map((s) => ({ studentId: s.id, rollNumber: s.rollNumber ?? "", name: s.name, status: null, ...(s.status === "DETAINED" ? { detained: true as const } : {}) }));

/**
 * One period of the class for the person marking it: the same checks as a regular class (own period or a leave
 * substitute's, its posting window, offline and Late Marking, check-in), then the saved sheet or a blank one.
 */
export async function openProgrammePeriod(
  db: Firestore, actor: ProgrammeActor,
  q: { classId: string; date: string; periodNumber: number; batch?: string; lateMark?: { reason: string } | null; offline?: OfflineMark | null },
  now: Date = new Date(),
) {
  const { classId, date, periodNumber } = q;
  const batch = cleanProgrammeBatch(q.batch);
  const collegeRef = college(db, actor.collegeId);
  const facultyId = await resolveSlotOwnerId(db, actor.collegeId, actor.uid);
  const notYours: Refusal = { error: "You are not assigned to teach this subject", status: 403 };
  if (!facultyId) return notYours;
  // A period they asked a colleague to take, not answered yet (lib/classAdjustments/pendingSent.ts).
  const waiting = pendingSentFor(await loadPendingSent(db, actor.collegeId, facultyId, date), periodNumber, { elective: { groupId: classId, batch } });
  if (waiting) return { error: pendingSentMessage(waiting), status: 409, code: "ADJUSTMENT_PENDING" };

  const mine = await collegeRef.collection("teachingAssignments").where("facultyId", "==", facultyId).where("electiveGroupId", "==", classId).get();
  let assignments = mine.docs.filter((d) => !!d.get("sectionId") && !d.get("isPast") && inBatch(d.data() as SectionAssignment, batch)).map((d) => ({ ...(d.data() as SectionAssignment), id: d.id }));
  let covering = false;
  // A period handed over through Adjust a Class is marked under the giver's assignments.
  const handed = assignments.length === 0
    ? (await classAdjustmentLegsOn(db, actor.collegeId, date, { fresh: true }))
      .filter((l) => l.toFacultyId === facultyId && l.elective?.groupId === classId && l.periodNumber === periodNumber)
    : [];
  if (handed.length) {
    const docs = await db.getAll(...[...new Set(handed.map((l) => l.fromAssignmentId))].map((id) => collegeRef.collection("teachingAssignments").doc(id)));
    assignments = docs.filter((d) => d.exists && !!d.get("sectionId") && !d.get("isPast") && inBatch(d.data() as SectionAssignment, batch))
      .map((d) => ({ ...(d.data() as SectionAssignment), id: d.id, facultyName: handed[0].toFacultyName }));
  }
  if (assignments.length === 0) {
    covering = true;
    // A leave substitute for this period marks it under the absent faculty's assignments.
    const ids = [...new Set((await substituteDay(db, actor.collegeId, facultyId, date, { fresh: true })).attendanceOnly
      .filter((s) => s.electiveGroupId === classId && s.periodNumber === periodNumber).map((s) => s.assignmentId))];
    if (ids.length) {
      const [me, ...docs] = await db.getAll(collegeRef.collection("facultyMembers").doc(facultyId), ...ids.map((id) => collegeRef.collection("teachingAssignments").doc(id)));
      const facultyName = me.exists ? facultyDisplayName(me.data() as FacultyMember) : "";
      assignments = docs.filter((d) => d.exists && !!d.get("sectionId") && !d.get("isPast") && inBatch(d.data() as SectionAssignment, batch))
        .map((d) => ({ ...(d.data() as SectionAssignment), id: d.id, ...(facultyName ? { facultyName } : {}) }));
    }
  }
  if (assignments.length === 0) return notYours;
  assignments.sort((a, b) => a.id.localeCompare(b.id));
  const first = assignments[0];

  let win = await checkFacultyPeriodWindow(db, actor.collegeId, facultyId, first.id, date, now, periodNumber);
  if (!win.ok && q.offline) {
    win = await checkFacultyPeriodWindow(db, actor.collegeId, facultyId, first.id, date, now, periodNumber, { untilEndOfDay: true });
  }
  let startTime = win.ok ? win.startTime : "";
  let late: { reason: string; openedAt: string; notCheckedIn?: boolean } | null = null;
  if (!win.ok) {
    if (!q.lateMark || covering) return { error: periodWindowMessage(win), status: 403 };
    let refusal = "";
    for (const a of assignments) {
      const check = await checkLatePeriod(db, actor.collegeId, { uid: actor.uid, facultyMemberId: facultyId }, a.id, date, periodNumber, now);
      if (check.ok) {
        startTime = check.startTime;
        late = { reason: q.lateMark.reason, openedAt: now.toISOString(), ...(check.notCheckedIn ? { notCheckedIn: true } : {}) };
        break;
      }
      refusal = check.message;
    }
    if (!late) return { error: refusal, status: 403, code: "LATE_MARK_REFUSED" };
  }
  const gate = await checkMarkGate(db, actor.collegeId, { uid: actor.uid, role: actor.role }, date, late ? "LATE" : q.offline ? "OFFLINE" : "LIVE", { startTime }, now);
  if (!gate.ok) return { error: gate.message, status: 403, code: gate.code };

  const term = { academicYear: await resolveAcademicYearForDate(db, actor.collegeId, date, now), semester: first.timetableSemester! };
  const ref = collegeRef.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(classId, term.academicYear, term.semester, date, periodNumber, batch));
  const saved = await ref.get();
  let entries = saved.get("entries") as StudentAttendanceEntry[] | undefined;
  if (!entries) {
    const students = await programmeStudents(db, actor.collegeId, classId, term, assignments, date, batch);
    if (students.length === 0) return { error: "No students are in this class for this period. Contact your HOD.", status: 400 };
    entries = applyOnDutyToEntries(blankEntries(students), await loadOnDutyDay(db, actor.collegeId, date), periodNumber);
  }
  const session = {
    ...(saved.exists ? saved.data() : {
      collegeId: actor.collegeId, classId, programme: first.programme, subjectId: first.subjectId, subjectName: first.subjectName,
      subjectCode: first.subjectCode, semester: term.semester, academicYear: term.academicYear, facultyId: actor.uid,
      facultyName: first.facultyName, date, periodNumber, batch, status: "DRAFT", classNotes: "", totalStudents: entries.length, presentCount: 0,
    }),
    id: ref.id, assignmentId: first.id, department: first.department, sectionName: batch === PROGRAMME_BATCH ? labelOf(first.programme) : `${labelOf(first.programme)} ${programmeBatchLabel(batch)}`, entries,
    ...(covering ? { attendanceOnly: true } : {}),
    ...(late ? { lateMark: late } : {}),
  } as unknown as StudentAttendanceSession & { id: string };
  return { ref, session, submitted: saved.exists, late, covering, first, classId, term, batch };
}

/** Saves and submits a period, once. A submitted period is changed only by the HOD's / Principal's correction. */
export async function submitProgrammePeriod(
  db: Firestore, actor: ProgrammeActor, id: string,
  body: { entries?: { studentId: string; status: "PRESENT" | "ABSENT" | null }[]; classNotes?: string; lateMark?: { reason: string } | null; offline?: OfflineMark | null },
  now: Date = new Date(),
): Promise<Refusal | { session: Record<string, unknown> }> {
  const parts = parseProgrammeSessionId(id);
  if (!parts) return { error: "Record not found. It may have been deleted.", status: 404 };
  const open = await openProgrammePeriod(db, actor, { ...parts, lateMark: body.lateMark, offline: body.offline }, now);
  if ("error" in open) return open;
  if (open.ref.id !== id) return { error: "Record not found. It may have been deleted.", status: 404 };
  const done: Refusal = { error: "Attendance has already been submitted and cannot be edited", status: 409 };
  if (open.submitted) return done;

  const entries = mergeMarkUpdates(open.session.entries, new Map((body.entries ?? []).map((e) => [e.studentId, e.status])));
  if (entries.some((e) => e.status == null)) return { error: "Mark attendance for all students before submitting", status: 400 };
  let classNotes = String(body.classNotes ?? "").trim();
  if (!classNotes) {
    if (!open.covering) return { error: "Record of the Class Work is required before submitting attendance", status: 400 };
    classNotes = `Attendance only - substitute: ${open.session.facultyName || "covering faculty"}`;
  }

  const { session, late, first } = open;
  const doc = {
    collegeId: actor.collegeId, classId: open.classId, programme: first.programme,
    subjectId: first.subjectId, subjectName: first.subjectName, subjectCode: first.subjectCode,
    semester: open.term.semester, academicYear: open.term.academicYear, facultyId: actor.uid, facultyName: session.facultyName,
    date: parts.date, periodNumber: parts.periodNumber, batch: open.batch, status: "SUBMITTED", entries, totalStudents: entries.length,
    presentCount: presentCountOf(entries), classNotes, submittedAt: now, createdAt: now, updatedAt: now,
    ...(late ? { lateMark: { ...late, submittedAt: now.toISOString() } } : {}),
    ...(body.offline ? { markedOffline: offlineStamp(body.offline, now) } : {}),
  };
  const written = await db.runTransaction(async (tx) => {
    if ((await tx.get(open.ref)).exists) return false;
    tx.set(open.ref, doc);
    return true;
  });
  if (!written) return done;
  if (late) await notifyProgrammeLate(db, actor, open.classId, open.term, doc);
  return { session: { ...doc, id } };
}

/** After a late posting: the offering department's HOD is told (the Principal when that HOD posted it). */
async function notifyProgrammeLate(
  db: Firestore, actor: ProgrammeActor, classId: string, term: ProgrammeTerm,
  s: { facultyName: string; subjectName: string; programme?: string; periodNumber: number; date: string; lateMark?: { reason: string; notCheckedIn?: boolean } },
): Promise<void> {
  try {
    const klass = (await classRef(db, actor.collegeId, classId, term).get()).data() as ProgrammeClassDoc | undefined;
    if (!klass) return;
    const message = `${s.facultyName || "A faculty member"} marked ${s.subjectName} (${labelOf(s.programme)}, Period ${s.periodNumber}) for ${dmy(s.date)} late${s.lateMark?.notCheckedIn ? " - not checked in that day" : ""}. Reason: ${s.lateMark?.reason ?? ""}`;
    const hods = (await classHodUids(db, actor.collegeId, klass.department, klass.year)).filter((u) => u !== actor.uid);
    if (hods.length === 0) {
      await notifyRole(db, actor.collegeId, "PRINCIPAL", "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/principal/attendance-completion");
      return;
    }
    for (const uid of hods) await notify(db, actor.collegeId, uid, "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/hod/attendance-completion");
  } catch (err) {
    console.error("[programme late notify]", err);
  }
}

/** The slice of a resolved day period (lib/attendance/checkInRuleServer) a Mark Attendance row needs. */
export interface ProgrammeDayPeriod {
  slot: {
    assignmentId: string; periodNumber: number; subjectId?: string; subjectName?: string; year: number; courseId: string; classroom?: string | null;
    electiveGroupId?: string; electiveBatch?: string; programme?: string; academicYear?: string | null; semester?: number | null;
  };
  startTime: string; endTime: string; closeTime: string;
  unavailableReason?: UnavailableReason; allocated?: boolean; attendanceOnly?: boolean;
}

const toMin = (hhmm: string) => (hhmm ? Number(hhmm.split(":")[0]) * 60 + Number(hhmm.split(":")[1]) : Number.MAX_SAFE_INTEGER);

/** Today's Honors / Minor rows: the class's slot in every section it sits in, folded into one row per period. */
export async function programmeTodayPeriods(
  db: Firestore, collegeId: string, dayPeriods: ProgrammeDayPeriod[], date: string, nowMinutes: number, withRosters: boolean,
) {
  const groups = new Map<string, ProgrammeDayPeriod[]>();
  for (const p of dayPeriods) {
    const key = `${p.slot.electiveGroupId}|${cleanProgrammeBatch(p.slot.electiveBatch)}|${p.slot.periodNumber}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const collegeRef = college(db, collegeId);
  const onDutyDay = withRosters && groups.size ? await loadOnDutyDay(db, collegeId, date) : null;
  return Promise.all([...groups.values()].map(async (list) => {
    list.sort((a, b) => a.slot.assignmentId.localeCompare(b.slot.assignmentId));
    const p = list[0];
    const { slot } = p;
    const classId = slot.electiveGroupId!;
    const term = { academicYear: slot.academicYear!, semester: slot.semester! };
    const batch = cleanProgrammeBatch(slot.electiveBatch);
    const id = programmeAttendanceId(classId, term.academicYear, term.semester, date, slot.periodNumber, batch);
    const [saved, ...docs] = await db.getAll(
      collegeRef.collection(PROGRAMME_ATTENDANCE).doc(id),
      ...[...new Set(list.map((x) => x.slot.assignmentId))].map((a) => collegeRef.collection("teachingAssignments").doc(a)),
    );
    const assignments = docs.filter((d) => d.exists && !!d.get("sectionId")).map((d) => ({ ...(d.data() as SectionAssignment), id: d.id }));
    const first = assignments[0];
    const sectionName = batch === PROGRAMME_BATCH ? labelOf(slot.programme) : `${labelOf(slot.programme)} ${programmeBatchLabel(batch)}`;
    const session = saved.exists
      ? { ...(saved.data() as StudentAttendanceSession), id, assignmentId: slot.assignmentId, sectionName }
      : null;
    const isOpen = !!p.allocated || (!p.unavailableReason && nowMinutes >= toMin(p.startTime) && nowMinutes < toMin(p.closeTime));
    const roster = withRosters
      ? applyOnDutyToEntries(blankEntries(await programmeStudents(db, collegeId, classId, term, assignments, date, batch)), onDutyDay, slot.periodNumber)
        .map((e) => ({ studentId: e.studentId, rollNumber: e.rollNumber, name: e.name, status: e.status === "ON_DUTY" ? "ON_DUTY" as const : null, ...(e.locked ? { locked: e.locked, lockedStatus: e.status === "PRESENT" ? "PRESENT" as const : "ABSENT" as const, ...(e.lockLabel ? { lockLabel: e.lockLabel } : {}) } : {}), ...(e.detained ? { detained: true as const } : {}) }))
      : undefined;
    return {
      assignmentId: slot.assignmentId, periodNumber: slot.periodNumber, startTime: p.startTime, endTime: p.endTime, closeTime: p.closeTime,
      unavailableMessage: p.unavailableReason && !p.allocated ? UNAVAILABLE_MESSAGES[p.unavailableReason] : null,
      department: first?.department ?? "", courseId: slot.courseId, courseName: first?.courseName ?? "", year: slot.year,
      // The class id stands for the section, so back-to-back periods group like a lab.
      sectionId: batch === PROGRAMME_BATCH ? classId : `${classId}|${batch}`, sectionName, subjectId: slot.subjectId ?? "", subjectName: slot.subjectName ?? "",
      classroom: slot.classroom ?? null, sessionId: id, session, sessionStatus: session?.status ?? null, sharedSubmittedBy: null,
      isOpen, phase: isOpen ? "OPEN" as const : p.unavailableReason || nowMinutes < toMin(p.startTime) ? "UPCOMING" as const : "ENDED" as const,
      labBatch: null, allocated: p.allocated, adjustedFrom: null, attendanceOnly: !!p.attendanceOnly, crt: false,
      ...(roster ? { roster } : {}),
    };
  }));
}
