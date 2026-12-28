export const dynamic = "force-dynamic";

import { isProgramme, PROGRAMME_ATTENDANCE_MESSAGE } from "@/lib/programmes/rules";
import { hodOwnsClass } from "@/lib/studentAttendance/hodClasses";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { isStudentAttendanceEditOpen, STUDENT_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/studentAttendance/editWindow";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import {
  departmentOfficeBlocked, facultyWindowClosed, FACULTY_WINDOW_OPEN_MESSAGE, OFFICE_ATTENDANCE_DENIED_MESSAGE,
} from "@/lib/attendance/officeCorrectionAccess";
import { istDateFromParts, istMidnightUTC } from "@/lib/attendance/istTime";
import { applyOnDutyToEntries, loadOnDutyDay, presentCountOf } from "@/lib/studentAttendance/onDuty";
import { fetchSectionStudentsOn } from "@/lib/students/sectionRoster";
import { enrolledStudentIds, onlyEnrolled } from "@/lib/openElectives/rosterFilter";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { FacultyMember, Section, StudentAttendanceSession, TeachingAssignment } from "@/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Department Office correction flow: a faculty member only gets a live
// window to post student attendance themselves (see checkFacultyPeriodWindow
// in POST /api/college/student-attendance) - if that window closes with
// nothing submitted, this is the ONLY other way it can ever be recorded (the
// live route never accepts a non-today date, and there is no other writer of
// this collection - see student-attendance/[id]/route.ts). HOD acts here
// directly; DEPARTMENT_OFFICE reaches the same authorization because it's
// normalized to role "HOD" in the session (see UserRole's own doc-comment in
// src/types/core.ts) - no separate role branch needed. The College Admin / Principal (role PRINCIPAL) may also
// post or correct, for every department; their saves are stamped `adminUpdated` ("Updated by <name> (Admin)").
// The Vice Principal is not included.
// Reuses this collection's existing two-step shape (POST loads/creates a
// DRAFT + roster, PATCH at .../office-correction/[id] edits and submits) -
// matching the faculty-facing student-attendance route this mirrors.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL");
    const body = (await readJsonBody(request)) as {
      facultyId?: string;
      assignmentId?: string;
      date?: string;
      periodNumber?: number;
      reason?: string;
    };
    const facultyId = body.facultyId?.trim();
    const assignmentId = body.assignmentId?.trim();
    const date = body.date?.trim();
    const periodNumber = body.periodNumber;
    const reason = body.reason?.trim();

    if (!facultyId || !assignmentId || !date || !DATE_RE.test(date) || periodNumber == null) {
      return NextResponse.json(
        { error: "facultyId, assignmentId, a valid date (YYYY-MM-DD) and periodNumber are required" },
        { status: 400 }
      );
    }
    // The reason is asked for when the change is saved (PATCH [id], mandatory and audited there) - opening the
    // roster to edit needs none.

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const facultySnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
    if (!facultySnap.exists) {
      return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
    }
    const faculty = facultySnap.data() as FacultyMember;

    // The scope that matters is the SECTION's department (checked below once it is resolved, and by
    // PATCH too); the faculty's own department is not what is being edited.
    let hodScope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null = null;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      hodScope = scope;
      // A Department Office head holds the HOD's authority except here: the HOD must have switched this on.
      if (await departmentOfficeBlocked(db, session.collegeId, session, scope.ownDepartmentNames)) {
        return NextResponse.json({ error: OFFICE_ATTENDANCE_DENIED_MESSAGE }, { status: 403 });
      }
    }

    const [y, m, d] = date.split("-").map(Number);
    const docDate = istDateFromParts(y, m, d);
    if (docDate > istMidnightUTC(new Date())) {
      return NextResponse.json({ error: "Cannot post attendance for a future date" }, { status: 400 });
    }

    const assignmentSnap = await collegeRef.collection("teachingAssignments").doc(assignmentId).get();
    if (!assignmentSnap.exists) {
      return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
    }
    const assignment = assignmentSnap.data() as TeachingAssignment;
    if (isProgramme(assignment as { programme?: unknown })) return NextResponse.json({ error: PROGRAMME_ATTENDANCE_MESSAGE }, { status: 409 });
    if (assignment.isPast) {
      return NextResponse.json({ error: "This assignment does not belong to that faculty member" }, { status: 400 });
    }

    // Confirms a real PUBLISHED period exists for this exact
    // (assignment, date, period) - never invented from the request body -
    // and gives us the period's own scheduled end time, needed to refuse a
    // period that hasn't ended yet (the faculty still has their own window;
    // see resolvePeriodCompletionStatus's PENDING vs NOT_MARKED split, the
    // same rule the "Not Posted Faculty" report already applies).
    const periodsForDate = await getFacultyPeriodsForDate(db, session.collegeId, facultyId, date, undefined, { semesterOnDate: true });
    const matchedPeriod = periodsForDate.find(
      (p) => p.slot.assignmentId === assignmentId && p.slot.periodNumber === periodNumber
    );
    if (!matchedPeriod) {
      return NextResponse.json(
        { error: assignment.facultyId !== facultyId
          ? "This assignment does not belong to that faculty member"
          : "No published class period matches this faculty/assignment/date/period combination" },
        { status: 400 }
      );
    }
    // A period under someone else's assignment is fine when it is this faculty member's period that day: a leave
    // substitute taking attendance only (the absent faculty's assignment, lib/leave/substituteTeaching.ts) or a class
    // adjustment - getFacultyPeriodsForDate already lists exactly those, so `matchedPeriod` proves it.
    // Only once the period is over: a past day, or today after the period's own end time.
    if (!facultyWindowClosed(date, matchedPeriod.endTime)) {
      return NextResponse.json({ error: FACULTY_WINDOW_OPEN_MESSAGE }, { status: 403 });
    }

    let sectionId: string | undefined;
    let department: string;
    let sectionName: string;
    let year: number | undefined;
    let courseId: string | undefined;
    if (assignment.sectionId) {
      const sectionSnap = await collegeRef.collection("sections").doc(assignment.sectionId).get();
      if (!sectionSnap.exists) {
        return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      }
      const section = sectionSnap.data() as Section;
      sectionId = assignment.sectionId;
      department = section.department;
      sectionName = section.name;
      year = section.year;
      courseId = section.courseId;
    } else {
      department = assignment.department;
      sectionName = assignment.section?.trim() || "Section";
    }
    // The class's section decides (own departments, sub-departments, a coordinated branch's shared year).
    if (hodScope && !(await hodOwnsClass(db, session.collegeId, session.uid, hodScope, { sectionId, department }))) {
      return NextResponse.json({ error: "That class is not in your department" }, { status: 403 });
    }
    // Checked here, not earlier: the semester rule needs the section's course-year (see editWindow.ts).
    if (!(await isStudentAttendanceEditOpen(db, session.collegeId, { sectionId, year }, docDate))) {
      return NextResponse.json({ error: STUDENT_EDIT_WINDOW_CLOSED_MESSAGE }, { status: 403 });
    }

    const id = `${assignmentId}_${date}_${periodNumber}`;
    const ref = collegeRef.collection("studentAttendance").doc(id);
    const semester = assignment.sectionId ? assignment.timetableSemester : assignment.semester;

    // An existing session (DRAFT or SUBMITTED) is handed back as-is so the
    // HOD/office can correct it via PATCH - never overwritten here.
    const existingSnap = await ref.get();
    if (existingSnap.exists) {
      const existing = existingSnap.data() as StudentAttendanceSession;
      return NextResponse.json({ session: { ...existing, id } });
    }

    // department/sectionName/year/courseId were already resolved off the
    // assignment (and its Section doc, when it has one) above - reuse them
    // rather than re-fetching the same Section doc a second time. Also
    // narrows to the matched period's own labBatch (split lab period, see
    // TimetableSlot.labBatch) so an office-corrected roster is never wider
    // than the roster the faculty's own live session would have used (see
    // student-attendance/route.ts's own POST).
    const labBatch = effectiveLabBatch(
      matchedPeriod.slot.labBatch, await loadLabBatchModes(db, session.collegeId, [{ sectionId, subjectId: assignment.subjectId }]),
      sectionId, assignment.subjectId, assignment.facultyId, matchedPeriod.slot.batchPinned, matchedPeriod.slot,
    );
    // The same lab shared by several faculty (whole section, or the same lab batch) is one class: a colleague already
    // holds it, so that session is handed back to correct - a second copy would count the period twice.
    // A Counselling period: each counsellor's students are their own class - no shared-class hand-back (lib/counselling).
    const counsellorUid = assignment.counselling === true && assignment.counsellorUid ? assignment.counsellorUid : undefined;
    if (sectionId && !counsellorUid) {
      const opened = await collegeRef.collection("studentAttendance")
        .where("sectionId", "==", sectionId).where("date", "==", date).where("periodNumber", "==", periodNumber).limit(10).get();
      // Batches of one elective are separate classes (each has its own students and faculty), never "the same class".
      const other = (assignment as { electiveBatch?: string }).electiveBatch ? undefined : opened.docs.find((d) => d.get("assignmentId") !== assignmentId && d.get("subjectId") === assignment.subjectId
        && String(d.get("labBatch") ?? "") === (labBatch ?? ""));
      if (other) return NextResponse.json({ session: { ...(other.data() as StudentAttendanceSession), id: other.id } });
    }
    // Correcting an earlier day: a student who joined after it (Date of Joining) is not on that day's list.
    // An elective period lists only the students enrolled in it (same as the faculty's own session).
    const enrolled = await enrolledStudentIds(db, session.collegeId, {
      subjectId: assignment.subjectId, academicYear: await resolveAcademicYearForDate(db, session.collegeId, date), semester,
      batch: (assignment as { electiveBatch?: string }).electiveBatch,
    });
    const students = onlyEnrolled(sortStudentsForList(await fetchSectionStudentsOn(collegeRef, { department, sectionName, year, courseId, labBatch, ...(counsellorUid ? { counsellorUid } : {}) }, date)), enrolled)
      .filter((st) => joinedBy(st, date));

    const markerSnap = await collegeRef.collection("users").doc(session.uid).get();
    const markerName = (markerSnap.data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date();
    // Same overlay the faculty's own session gets: students officially away arrive ON_DUTY.
    const roster = applyOnDutyToEntries(
      students.map((s) => ({ studentId: s.id, rollNumber: s.rollNumber, name: s.name, status: null as null })),
      await loadOnDutyDay(db, session.collegeId, date),
      periodNumber
    );
    // The academic year this session belongs to - see student-attendance/route.ts.
    const academicYear = await resolveAcademicYearForDate(db, session.collegeId, date, now);

    const attendanceSession = {
      collegeId: session.collegeId,
      department,
      assignmentId,
      ...(sectionId ? { sectionId } : {}),
      sectionName,
      ...(year != null ? { year } : {}),
      // Same stamp the faculty's own session gets, so semester-filtered reports place this one correctly.
      ...(semester != null ? { semester } : {}),
      academicYear,
      subjectId: assignment.subjectId,
      subjectName: assignment.subjectName,
      subjectCode: assignment.subjectCode,
      // StudentAttendanceSession.facultyId is the LOGIN uid (what class-work-
      // records/route.ts queries by), NOT the facultyMembers doc id the rest
      // of this route works in (assignment.facultyId, the `facultyId` param
      // above) - resolve via the target's own FacultyMember.userUid so a
      // faculty who's had their attendance office-corrected still sees it on
      // their own Attendance Report.
      facultyId: faculty.userUid ?? facultyId,
      // A leave substitute taking attendance only: the session is theirs, under the absent faculty's assignment -
      // recorded exactly as the substitute's own posting would be (student-attendance POST).
      ...(assignment.facultyId !== facultyId
        ? {
          facultyName: facultyDisplayName(faculty),
          ...(matchedPeriod.attendanceOnly ? {
            substituteForFacultyId: assignment.facultyId,
            substituteForFacultyName: assignment.facultyName ?? "",
            attendanceOnly: true,
          } : {}),
        }
        : { facultyName: assignment.facultyName ?? facultyDisplayName(faculty) }),
      ...(matchedPeriod.adjustedFrom ? { classAdjustment: matchedPeriod.adjustedFrom } : {}),
      date,
      periodNumber,
      ...(labBatch ? { labBatch } : {}),
      ...(counsellorUid ? { counselling: true, counsellorUid } : {}),
      status: "DRAFT" as const,
      entries: roster,
      totalStudents: students.length,
      presentCount: presentCountOf(roster),
      classNotes: "",
      submittedAt: null,
      postedBy: "OFFICE" as const,
      correctedByUid: session.uid,
      correctedByName: markerName,
      ...(reason ? { correctionReason: reason } : {}),
      createdAt: now,
      updatedAt: now,
    };

    const conflictSession = await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(ref);
      if (freshSnap.exists) {
        return freshSnap.data() as StudentAttendanceSession;
      }
      tx.set(ref, attendanceSession);
      return null;
    });

    if (conflictSession) {
      return NextResponse.json({ session: { ...conflictSession, id } });
    }

    return NextResponse.json({ session: { id, ...attendanceSession } }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/office-correction POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
