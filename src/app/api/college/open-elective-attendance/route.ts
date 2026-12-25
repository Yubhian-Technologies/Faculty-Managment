export const dynamic = "force-dynamic";

import { classEnrollments } from "@/lib/programmes/server";
import { isProgrammeClassId, programmeAttendanceId, programmeKindOf, PROGRAMME_ATTENDANCE, PROGRAMME_LABELS } from "@/lib/programmes/rules";
import { notifyProgrammeLate } from "@/lib/programmes/missed";
import { parseLateMark } from "@/lib/studentAttendance/lateMark";
import { checkLatePeriod } from "@/lib/studentAttendance/lateMarkServer";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { istDateKey } from "@/lib/attendance/istTime";
import { checkFacultyPeriodWindow, periodWindowMessage } from "@/lib/timetable/currentPeriod";
import { checkMarkGate } from "@/lib/attendance/checkInRuleServer";
import { applyOnDutyToEntries, loadOnDutyDay, presentCountOf } from "@/lib/studentAttendance/onDuty";
import { applyTallyDeltaInTx } from "@/lib/studentAttendance/dayTally";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import { fetchSectionStudentsCached } from "@/lib/students/sectionRosterCache";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { enrolledStudentIds } from "@/lib/openElectives/rosterFilter";
import { electiveSessionId } from "@/lib/openElectives/groupPeriods";
import { bySectionThenGiven, marksError, splitBySection, type BatchStudent, type GroupMark } from "@/lib/openElectives/groupAttendance";
import type { Firestore } from "firebase-admin/firestore";
import { substituteDay } from "@/lib/leave/substituteTeaching";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { FacultyMember, StudentAttendanceSession, StudentRecord } from "@/types";
import { expireAttendanceHistory } from "@/lib/studentAttendance/overviewHistory";

// Attendance for ONE elective batch of a period, marked once - the batch's students come from several sections and are
// one list for its faculty. The list is saved as one ordinary SUBMITTED session per section, built on that section's own
// assignment (created when the faculty was assigned the batch), so reports, percentages, late marking, the check-out rule
// and corrections read it like any other class. Re-submitting replaces the earlier marks (the tally is corrected).
// ponytail: no Late Marking / offline queue from this combined card for electives - a missed period is marked per section
// through Missed Classes, which uses the same normal sessions. Honors / Minor classes have no per-section sessions, so
// this route does take their late posting (&late=1 / lateMark: { reason }).

const MAX_CLASS_NOTES = 5000;

type SectionAssignment = {
  id: string; sectionId: string; sectionName: string; department: string; year: number; courseId: string;
  subjectId: string; subjectName: string; subjectCode: string; facultyName: string; timetableSemester?: number; programme?: string;
};

/** The caller's own assignments of this batch (one per section), the period window, and the batch's students. */
async function load(
  session: { collegeId: string; uid: string; role: string }, groupId: string, batch: string, periodNumber: number, date: string,
  late = false,
) {
  const db = getAdminDb();
  const collegeRef = db.collection("colleges").doc(session.collegeId);
  if (!groupId || !batch || !Number.isInteger(periodNumber)) return { error: "Select an elective batch.", status: 400 as const };
  const isLate = late && isProgrammeClassId(groupId);
  if (!isLate && date !== istDateKey(new Date())) return { error: "Attendance can only be marked for the current date.", status: 400 as const };

  const facultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
  if (!facultyId) return { error: "This batch is not yours to mark.", status: 403 as const };
  const mine = await collegeRef.collection("teachingAssignments").where("facultyId", "==", facultyId).where("electiveGroupId", "==", groupId).get();
  let assignments = mine.docs
    .filter((d) => d.get("electiveBatch") === batch && !!d.get("sectionId"))
    .map((d) => ({ id: d.id, ...(d.data() as object) }) as SectionAssignment);
  const covering = assignments.length === 0;
  if (covering) {
    // A leave substitute for this batch's period marks it under the absent faculty's assignments.
    const covered = (await substituteDay(db, session.collegeId, facultyId, date, { fresh: true })).attendanceOnly
      .filter((s) => s.electiveGroupId === groupId && s.electiveBatch === batch && s.periodNumber === periodNumber);
    const ids = [...new Set(covered.map((s) => s.assignmentId))];
    if (ids.length) {
      const [me, ...docs] = await db.getAll(collegeRef.collection("facultyMembers").doc(facultyId), ...ids.map((id) => collegeRef.collection("teachingAssignments").doc(id)));
      const facultyName = me.exists ? facultyDisplayName(me.data() as FacultyMember) : "";
      assignments = docs
        .filter((d) => d.exists && !!d.get("sectionId") && !d.get("isPast"))
        .map((d) => ({ id: d.id, ...(d.data() as object), ...(facultyName ? { facultyName } : {}) }) as SectionAssignment);
    }
  }
  if (assignments.length === 0) return { error: "This batch is not yours to mark.", status: 403 as const };

  // The same window check a normal class gets: on the published timetable now, between its start and the posting close.
  // A missed Honors / Minor period instead passes the Late Marking rules (own class only, never as a substitute).
  const now = new Date();
  let startTime = "";
  let notCheckedIn = false;
  if (isLate) {
    if (covering) return { error: "This class is not yours to post late.", status: 403 as const };
    let refusal = "";
    for (const a of assignments) {
      const check = await checkLatePeriod(db, session.collegeId, { uid: session.uid, facultyMemberId: facultyId }, a.id, date, periodNumber, now);
      if (check.ok) { startTime = check.startTime; notCheckedIn = check.notCheckedIn; refusal = ""; break; }
      refusal = check.message;
    }
    if (refusal) return { error: refusal, status: 403 as const };
  } else {
    const win = await checkFacultyPeriodWindow(db, session.collegeId, facultyId, assignments[0].id, date, now, periodNumber);
    if (!win.ok) return { error: periodWindowMessage(win), status: 403 as const };
    startTime = win.startTime;
  }
  const gate = await checkMarkGate(db, session.collegeId, { uid: session.uid, role: session.role }, date, isLate ? "LATE" : "LIVE", { startTime }, now);
  if (!gate.ok) return { error: gate.message, status: 403 as const, code: gate.code };

  const academicYear = await resolveAcademicYearForDate(db, session.collegeId, date, now);
  const students: BatchStudent[] = [];
  const assignmentOfSection = new Map<string, SectionAssignment>();
  // A Honors / Minor class: its own enrolments, and one attendance document for the whole class.
  const programme = isProgrammeClassId(groupId);
  const semester = assignments[0].timetableSemester!;
  const opted = programme
    ? new Set((await classEnrollments(db, session.collegeId, groupId, { academicYear, semester })).docs
      // A class split into batches: only this batch's students are listed and marked (batch 1 for a class never split).
      .filter((d) => String(d.get("electiveBatch") ?? "1") === batch).map((d) => String(d.get("studentId"))))
    : null;
  for (const a of assignments) {
    assignmentOfSection.set(a.sectionId, a);
    const enrolled = opted ?? await enrolledStudentIds(db, session.collegeId, { subjectId: a.subjectId, academicYear, semester: a.timetableSemester, batch });
    const roster = sortStudentsForList(await fetchSectionStudentsCached(collegeRef, { department: a.department, sectionName: a.sectionName, year: a.year, courseId: a.courseId }));
    for (const s of roster as StudentRecord[]) {
      if (!enrolled?.has(s.id) || !joinedBy(s, date)) continue;
      students.push({ id: s.id, rollNumber: s.rollNumber ?? "", name: s.name, sectionId: a.sectionId, sectionName: a.sectionName });
    }
  }
  if (students.length === 0) return { error: `No students are in batch ${batch} for this period.`, status: 400 as const };
  const programmeRef = programme
    ? collegeRef.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(groupId, academicYear, semester, date, periodNumber, batch))
    : null;
  return { db, collegeRef, assignments, assignmentOfSection, students: bySectionThenGiven(sortStudentsForList(students)), now, academicYear, subject: assignments[0], covering, programmeRef, semester, isLate, notCheckedIn };
}

/**
 * The batch's students the system sets for this period - On Duty (left out of the percentage), a permission that provides
 * attendance (counted present), or a gate pass (absent) - with the mark each one gets. Nobody marks these.
 */
async function lockedMarks(db: Firestore, collegeId: string, date: string, periodNumber: number, students: BatchStudent[], day?: Awaited<ReturnType<typeof loadOnDutyDay>>) {
  const onDutyDay = day === undefined ? await loadOnDutyDay(db, collegeId, date) : day;
  const probe = students.map((s) => ({ studentId: s.id, rollNumber: s.rollNumber, name: s.name, status: null as null }));
  const out = new Map<string, { status: string | null; lock: "ON_DUTY" | "PERMISSION" | "GATE_PASS" | "UNIT"; label?: string }>();
  for (const e of applyOnDutyToEntries(probe, onDutyDay, periodNumber)) {
    if (e.status === "ON_DUTY") out.set(e.studentId, { status: "ON_DUTY", lock: "ON_DUTY" });
    else if (e.locked) out.set(e.studentId, { status: e.status, lock: e.locked, ...(e.lockLabel ? { label: e.lockLabel } : {}) });
  }
  return out;
}

// ?groupId&batch&periodNumber&date -> the batch's students and any marks already saved for that date.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const groupId = url.searchParams.get("groupId") ?? "";
    const batch = url.searchParams.get("batch") ?? "";
    const periodNumber = Number(url.searchParams.get("periodNumber"));
    const date = url.searchParams.get("date") ?? "";
    const ctx = await load(session, groupId, batch, periodNumber, date, url.searchParams.get("late") === "1");
    if ("error" in ctx) return NextResponse.json({ error: ctx.error, code: "code" in ctx ? ctx.code : undefined }, { status: ctx.status });
    const locked = await lockedMarks(ctx.db, session.collegeId, date, periodNumber, ctx.students);
    const saved = new Map<string, string | null>();
    let classNotes = "";
    const sessionRefs = ctx.programmeRef
      ? [ctx.programmeRef]
      : ctx.assignments.map((a) => ctx.collegeRef.collection("studentAttendance").doc(electiveSessionId(a.id, date, periodNumber)));
    for (const ref of sessionRefs) {
      const snap = await ref.get();
      for (const e of ((snap.get("entries") ?? []) as { studentId: string; status: string | null }[])) saved.set(e.studentId, e.status);
      classNotes ||= String(snap.get("classNotes") ?? "");
    }
    return NextResponse.json({
      subjectName: ctx.subject.subjectName, subjectCode: ctx.subject.subjectCode, periodNumber,
      submitted: saved.size > 0,
      classNotes,
      covering: ctx.covering,
      students: ctx.students.map((s) => ({ ...s, status: locked.get(s.id) ? locked.get(s.id)!.status : (saved.get(s.id) ?? null), onDuty: locked.has(s.id), ...(locked.get(s.id) ? { lock: locked.get(s.id)!.lock, ...(locked.get(s.id)!.label ? { label: locked.get(s.id)!.label } : {}) } : {}) })),
    });
  } catch (err) {
    return errorResponse(err, "[open-elective-attendance GET]");
  }
}

// { groupId, batch, periodNumber, date, marks: { [studentId]: "PRESENT" | "ABSENT" }, classNotes } - every student of the
// batch, and the Record of the Class Work (optional for a leave substitute, who only takes attendance).
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const groupId = String(body.groupId ?? "");
    const batch = String(body.batch ?? "");
    const periodNumber = Number(body.periodNumber);
    const date = String(body.date ?? "");
    const rawMarks = (body.marks && typeof body.marks === "object" ? body.marks : {}) as Record<string, unknown>;
    let lateMark: { reason: string } | null;
    try { lateMark = parseLateMark(body.lateMark); } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }
    const ctx = await load(session, groupId, batch, periodNumber, date, !!lateMark);
    if ("error" in ctx) return NextResponse.json({ error: ctx.error, code: "code" in ctx ? ctx.code : undefined }, { status: ctx.status });

    // Students on an approved permission / gate pass this period are set by the system: nobody marks them.
    const onDutyDay = await loadOnDutyDay(ctx.db, session.collegeId, date);
    const onDuty = new Set((await lockedMarks(ctx.db, session.collegeId, date, periodNumber, ctx.students, onDutyDay)).keys());
    const marks: Record<string, unknown> = Object.fromEntries(Object.entries(rawMarks).filter(([id]) => !onDuty.has(id)));
    const bad = marksError(ctx.students.filter((s) => !onDuty.has(s.id)), marks);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });

    const bySection = splitBySection(ctx.students, { ...Object.fromEntries([...onDuty].map((id) => [id, null])), ...marks } as unknown as Record<string, GroupMark>);
    let classNotes = String(body.classNotes ?? "").trim();
    if (classNotes.length > MAX_CLASS_NOTES) return NextResponse.json({ error: `The Record of the Class Work can be at most ${MAX_CLASS_NOTES} characters.` }, { status: 400 });
    if (!classNotes) {
      if (!ctx.covering) return NextResponse.json({ error: "Enter the Record of the Class Work." }, { status: 400 });
      classNotes = `Attendance only - substitute: ${ctx.subject.facultyName || "covering faculty"}`;
    }

    if (ctx.programmeRef) {
      // Kept apart from studentAttendance: no percentage, tally or report of regular classes reads it.
      const entries = applyOnDutyToEntries([...bySection.values()].flat(), onDutyDay, periodNumber);
      const before = await ctx.programmeRef.get();
      // Late posting is for a missed period only; a submitted one is changed by the HOD's correction.
      if (ctx.isLate && before.exists) return NextResponse.json({ error: "Attendance of this class is already submitted. Ask your HOD to correct it." }, { status: 409 });
      const late = ctx.isLate && lateMark
        ? { lateMark: { reason: lateMark.reason, openedAt: ctx.now.toISOString(), ...(ctx.notCheckedIn ? { notCheckedIn: true } : {}) } }
        : {};
      const kept = before.get("lateMark") ? { lateMark: before.get("lateMark") } : {};
      await ctx.programmeRef.set({
        ...kept, ...late,
        collegeId: session.collegeId, classId: groupId, batch, programme: ctx.subject.programme,
        subjectId: ctx.subject.subjectId, subjectName: ctx.subject.subjectName, subjectCode: ctx.subject.subjectCode,
        semester: ctx.semester, academicYear: ctx.academicYear, facultyId: session.uid, facultyName: ctx.subject.facultyName,
        date, periodNumber, status: "SUBMITTED", entries, totalStudents: entries.length, presentCount: presentCountOf(entries),
        classNotes, submittedAt: ctx.now, createdAt: before.exists ? before.get("createdAt") : ctx.now, updatedAt: ctx.now,
      });
      if (ctx.isLate && lateMark) {
        const kind = programmeKindOf(ctx.subject.programme);
        await notifyProgrammeLate(ctx.db, session.collegeId, {
          facultyName: ctx.subject.facultyName, subjectName: ctx.subject.subjectName, kind: kind ? PROGRAMME_LABELS[kind] : "",
          periodNumber, date, reason: lateMark.reason, notCheckedIn: ctx.notCheckedIn, classId: groupId,
          academicYear: ctx.academicYear, semester: ctx.semester,
        }, session.uid);
      }
      return NextResponse.json({ saved: ctx.students.length, sections: bySection.size });
    }

    const writer = ctx.db.batch();
    for (const [sectionId, plain] of bySection) {
      const a = ctx.assignmentOfSection.get(sectionId)!;
      const entries = applyOnDutyToEntries(plain, onDutyDay, periodNumber);
      const ref = ctx.collegeRef.collection("studentAttendance").doc(electiveSessionId(a.id, date, periodNumber));
      const before = await ref.get();
      const doc = {
        collegeId: session.collegeId, department: a.department,
        assignmentId: a.id, sectionId, sectionName: a.sectionName, year: a.year,
        ...(a.timetableSemester != null ? { semester: a.timetableSemester } : {}), academicYear: ctx.academicYear,
        subjectId: a.subjectId, subjectName: a.subjectName, subjectCode: a.subjectCode,
        electiveBatch: batch, electiveGroupId: groupId,
        facultyId: session.uid, facultyName: a.facultyName,
        date, periodNumber,
        status: "SUBMITTED" as const, entries, totalStudents: entries.length, presentCount: presentCountOf(entries),
        classNotes, submittedAt: ctx.now, createdAt: before.exists ? before.get("createdAt") : ctx.now, updatedAt: ctx.now,
      };
      writer.set(ref, doc);
      applyTallyDeltaInTx(writer, ctx.db, session.collegeId, before.exists ? (before.data() as StudentAttendanceSession) : null, doc as unknown as StudentAttendanceSession);
    }
    await writer.commit();
    // The period counts in the Students overview, which keeps the days before today.
    expireAttendanceHistory(session.collegeId, [date]);
    return NextResponse.json({ saved: ctx.students.length, sections: bySection.size });
  } catch (err) {
    return errorResponse(err, "[open-elective-attendance POST]");
  }
}

function errorResponse(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
