export const dynamic = "force-dynamic";

import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import { isProgrammeClassId, PROGRAMME_ATTENDANCE_MESSAGE } from "@/lib/programmes/rules";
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
import { electiveAssignments, inAcademicYear } from "@/lib/openElectives/batchRoster";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { electiveSessionId } from "@/lib/openElectives/groupPeriods";
import { marksError, splitBySection, type BatchStudent, type GroupMark } from "@/lib/openElectives/groupAttendance";
import type { Firestore } from "firebase-admin/firestore";
import { substituteDay } from "@/lib/leave/substituteTeaching";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { legAssignmentId } from "@/lib/classAdjustments/rules";
import { isOnFullDayLeave, ON_LEAVE_POSTING_MESSAGE } from "@/lib/leave/onLeavePosting";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { FacultyMember, StudentAttendanceSession, StudentRecord } from "@/types";
import { expireAttendanceHistory } from "@/lib/studentAttendance/overviewHistory";

// Attendance for ONE elective batch of a period, marked once - the batch's students come from several sections and are
// one list for its faculty. The list is saved as one ordinary SUBMITTED session per section, built on that section's own
// assignment (created when the faculty was assigned the batch), so reports, percentages, late marking, the check-out rule
// and corrections read it like any other class. Re-submitting replaces the earlier marks (the tally is corrected).
// ponytail: no Late Marking / offline queue from this combined card for electives - a missed period is marked per section
// through Missed Classes, which uses the same normal sessions. Honors / Minor classes are not marked here: they are
// ordinary rows of Mark Attendance (lib/programmes/marking.ts).

const MAX_CLASS_NOTES = 5000;

type SectionAssignment = {
  id: string; sectionId: string; sectionName: string; department: string; year: number; courseId: string;
  subjectId: string; subjectName: string; subjectCode: string; facultyName: string; timetableSemester?: number; programme?: string;
};

/** The caller's own assignments of this batch (one per section), the period window, and the batch's students. */
async function load(
  session: { collegeId: string; uid: string; role: string }, groupId: string, batch: string, periodNumber: number, date: string, subjectId: string,
) {
  const db = getAdminDb();
  const collegeRef = db.collection("colleges").doc(session.collegeId);
  if (!groupId || !batch || !Number.isInteger(periodNumber)) return { error: "Select an elective batch.", status: 400 as const };
  if (isProgrammeClassId(groupId)) return { error: PROGRAMME_ATTENDANCE_MESSAGE, status: 409 as const };
  if (date !== istDateKey(new Date())) return { error: "Attendance can only be marked for the current date.", status: 400 as const };
  if (await isOnFullDayLeave(db, session.collegeId, session.uid, date)) return { error: ON_LEAVE_POSTING_MESSAGE, status: 403 as const };

  const facultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
  if (!facultyId) return { error: "This batch is not yours to mark.", status: 403 as const };
  // Two subjects of a group may both have this batch name, and last year's records are still there.
  const [ofGroup, currentYear] = await Promise.all([electiveAssignments(db, session.collegeId, groupId), resolveCollegeAcademicYear(db, session.collegeId)]);
  const ids = ofGroup.filter((a) => a.facultyId === facultyId && a.batch === batch && !!a.sectionId
    && (!subjectId || a.subjectId === subjectId) && inAcademicYear(a, currentYear)).map((a) => a.id);
  let assignments = ids.length
    ? (await db.getAll(...ids.map((id) => collegeRef.collection("teachingAssignments").doc(id))))
      .filter((d) => d.exists).map((d) => ({ id: d.id, ...(d.data() as object) }) as SectionAssignment)
    : [];
  if (new Set(assignments.map((a) => a.subjectId)).size > 1) return { error: "Unable to tell which subject's batch this is. Reload the page.", status: 409 as const };
  const covering = assignments.length === 0;
  if (covering) {
    // Someone else's batch for this period, marked under its faculty's assignments: handed over through Adjust a Class,
    // or covered as their leave substitute.
    const [legs, substitute] = await Promise.all([
      classAdjustmentLegsOn(db, session.collegeId, date, { fresh: true }),
      substituteDay(db, session.collegeId, facultyId, date, { fresh: true }),
    ]);
    const covered = [...new Set([
      ...legs
        .filter((l) => l.toFacultyId === facultyId && l.elective?.groupId === groupId && l.elective.batch === batch && l.periodNumber === periodNumber)
        .map(legAssignmentId),
      ...substitute.attendanceOnly
        .filter((s) => s.electiveGroupId === groupId && s.electiveBatch === batch && s.periodNumber === periodNumber)
        .map((s) => s.assignmentId),
    ])];
    if (covered.length) {
      const [me, ...docs] = await db.getAll(collegeRef.collection("facultyMembers").doc(facultyId), ...covered.map((id) => collegeRef.collection("teachingAssignments").doc(id)));
      const facultyName = me.exists ? facultyDisplayName(me.data() as FacultyMember) : "";
      assignments = docs
        .filter((d) => d.exists && !!d.get("sectionId") && !d.get("isPast") && (!subjectId || d.get("subjectId") === subjectId))
        .map((d) => ({ id: d.id, ...(d.data() as object), ...(facultyName ? { facultyName } : {}) }) as SectionAssignment);
    }
  }
  if (assignments.length === 0) return { error: "This batch is not yours to mark.", status: 403 as const };
  // Their own batch they asked a colleague to take, not answered yet (lib/classAdjustments/pendingSent.ts).
  const waiting = covering ? null : pendingSentFor(await loadPendingSent(db, session.collegeId, facultyId, date), periodNumber, { elective: { groupId, batch } });
  if (waiting) return { error: pendingSentMessage(waiting), status: 409 as const };

  // The same window check a normal class gets: on the published timetable now, between its start and the posting close.
  const now = new Date();
  const win = await checkFacultyPeriodWindow(db, session.collegeId, facultyId, assignments[0].id, date, now, periodNumber);
  if (!win.ok) return { error: periodWindowMessage(win), status: 403 as const };
  const gate = await checkMarkGate(db, session.collegeId, { uid: session.uid, role: session.role }, date, "LIVE", { startTime: win.startTime }, now);
  if (!gate.ok) return { error: gate.message, status: 403 as const, code: gate.code };

  const academicYear = await resolveAcademicYearForDate(db, session.collegeId, date, now);
  const students: BatchStudent[] = [];
  const assignmentOfSection = new Map<string, SectionAssignment>();
  for (const a of assignments) {
    assignmentOfSection.set(a.sectionId, a);
    const enrolled = await enrolledStudentIds(db, session.collegeId, { subjectId: a.subjectId, academicYear, semester: a.timetableSemester, batch });
    const roster = sortStudentsForList(await fetchSectionStudentsCached(collegeRef, { department: a.department, sectionName: a.sectionName, year: a.year, courseId: a.courseId }));
    for (const s of roster as StudentRecord[]) {
      if (!enrolled?.has(s.id) || !joinedBy(s, date)) continue;
      students.push({ id: s.id, rollNumber: s.rollNumber ?? "", name: s.name, sectionId: a.sectionId, sectionName: a.sectionName });
    }
  }
  if (students.length === 0) return { error: `No students are in batch ${batch} for this period.`, status: 400 as const };
  // One list in Regd. No order across the sections: grouped by section, the numbers jumped back at every section.
  return { db, collegeRef, assignments, assignmentOfSection, students: sortStudentsForList(students), now, academicYear, subject: assignments[0], covering };
}

/**
 * The batch's students the system sets for this period - On Duty (left out of the percentage), a permission that provides
 * attendance (counted present), or a gate pass (absent) - with the mark each one gets. Nobody marks these.
 */
async function lockedMarks(db: Firestore, collegeId: string, date: string, periodNumber: number, students: BatchStudent[], day?: Awaited<ReturnType<typeof loadOnDutyDay>>) {
  const onDutyDay = day === undefined ? await loadOnDutyDay(db, collegeId, date) : day;
  const probe = students.map((s) => ({ studentId: s.id, rollNumber: s.rollNumber, name: s.name, status: null as null }));
  const out = new Map<string, { status: string | null; lock: "ON_DUTY" | "PERMISSION" | "GATE_PASS" | "UNIT" | "EVENT"; label?: string }>();
  for (const e of applyOnDutyToEntries(probe, onDutyDay, periodNumber)) {
    if (e.status === "ON_DUTY") out.set(e.studentId, { status: "ON_DUTY", lock: "ON_DUTY" });
    else if (e.locked) out.set(e.studentId, { status: e.status, lock: e.locked, ...(e.lockLabel ? { label: e.lockLabel } : {}) });
  }
  return out;
}

// ?groupId&batch&subjectId&periodNumber&date -> the batch's students and any marks already saved for that date.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const groupId = url.searchParams.get("groupId") ?? "";
    const batch = url.searchParams.get("batch") ?? "";
    const periodNumber = Number(url.searchParams.get("periodNumber"));
    const date = url.searchParams.get("date") ?? "";
    const ctx = await load(session, groupId, batch, periodNumber, date, url.searchParams.get("subjectId") ?? "");
    if ("error" in ctx) return NextResponse.json({ error: ctx.error, code: "code" in ctx ? ctx.code : undefined }, { status: ctx.status });
    const locked = await lockedMarks(ctx.db, session.collegeId, date, periodNumber, ctx.students);
    const saved = new Map<string, string | null>();
    let classNotes = "";
    for (const a of ctx.assignments) {
      const snap = await ctx.collegeRef.collection("studentAttendance").doc(electiveSessionId(a.id, date, periodNumber)).get();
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

// { groupId, batch, subjectId, periodNumber, date, marks: { [studentId]: "PRESENT" | "ABSENT" }, classNotes } - every student of the
// batch, and the Record of the Class Work (optional for someone taking another faculty's batch - adjusted or on leave - who only takes attendance).
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const groupId = String(body.groupId ?? "");
    const batch = String(body.batch ?? "");
    const periodNumber = Number(body.periodNumber);
    const date = String(body.date ?? "");
    const rawMarks = (body.marks && typeof body.marks === "object" ? body.marks : {}) as Record<string, unknown>;
    const ctx = await load(session, groupId, batch, periodNumber, date, String(body.subjectId ?? ""));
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
