export const dynamic = "force-dynamic";

import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import { isProgramme } from "@/lib/programmes/rules";
import { openProgrammePeriod } from "@/lib/programmes/marking";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { offlineStamp, parseOfflineMark } from "@/lib/studentAttendance/offlineMark";
import { parseLateMark } from "@/lib/studentAttendance/lateMark";
import { checkLatePeriod } from "@/lib/studentAttendance/lateMarkServer";
import { dropLateMarkCache } from "@/lib/studentAttendance/lateMarkCache";
import { isOnFullDayLeave, ON_LEAVE_POSTING_MESSAGE } from "@/lib/leave/onLeavePosting";
import { checkMarkGate } from "@/lib/attendance/checkInRuleServer";
import { istDateKey } from "@/lib/attendance/istTime";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { checkFacultyPeriodWindow, periodWindowMessage } from "@/lib/timetable/currentPeriod";
import type { AdjustedFrom } from "@/lib/classAdjustments/rules";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { resolveSubstituteSlotsForDate } from "@/lib/leave/periodCoverage";
import { substituteDay, type CoverSlot } from "@/lib/leave/substituteTeaching";
import { checkAllocatedAccess } from "@/lib/studentAttendance/labAllocation";
import { facultyActiveOn, LAB_NOT_YOURS_MESSAGE, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { getNoClassReason, sectionsOffOn } from "@/lib/studentAttendance/classDay";
import { applyOnDutyToEntries, coverOf, liftStaleGatePassLocks, loadOnDutyDay, presentCountOf } from "@/lib/studentAttendance/onDuty";
import { applyTallyDeltaInTx } from "@/lib/studentAttendance/dayTally";
import { fetchSectionStudentsCached } from "@/lib/students/sectionRosterCache";
import { enrolledStudentIds, onlyEnrolled, NO_ENROLLED_MESSAGE } from "@/lib/openElectives/rosterFilter";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { CRT_COLLECTION, crtOwnSessionId } from "@/lib/crt/mirror";
import { findLabClash, isUntouchedDraft, labClashMessage, sharedSessionMessage } from "@/lib/studentAttendance/labClash";
import { expireAttendanceHistory } from "@/lib/studentAttendance/overviewHistory";
import type { FacultyMember, Section, StudentAttendanceEntry, StudentAttendanceSession, TeachingAssignment } from "@/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(request: Request) {
  try {
    // COLLEGE_STAFF (supporting staff) may post only a CRT period they were given - checked right after the assignment loads.
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as { assignmentId?: string; date?: string; periodNumber?: number; offline?: unknown; lateMark?: unknown };
    const assignmentId = body.assignmentId?.trim();
    const date = body.date?.trim();

    if (!assignmentId || !date || !DATE_RE.test(date)) {
      return NextResponse.json({ error: "assignmentId and a valid date (YYYY-MM-DD) are required" }, { status: 400 });
    }

    // Late Marking: a missed class posted after its window closed, with a reason (lib/studentAttendance/lateMark.ts).
    let lateMarkIn: { reason: string } | null;
    try { lateMarkIn = parseLateMark(body.lateMark); } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // No attendance on a day the college isn't teaching (holiday, summer
    // break, a day outside its configured working days).
    // The three independent first reads run together; their results are then
    // checked in the original order.
    const [closedReason, assignmentSnap, facultyMemberId] = await Promise.all([
      getNoClassReason(db, session.collegeId, date),
      collegeRef.collection("teachingAssignments").doc(assignmentId).get(),
      resolveSlotOwnerId(db, session.collegeId, session.uid),
    ]);
    if (closedReason) {
      return NextResponse.json({ error: lateMarkIn ? `No classes that day - ${closedReason}.` : `No classes today - ${closedReason}.` }, { status: 403 });
    }
    if (await isOnFullDayLeave(db, session.collegeId, session.uid, date)) {
      return NextResponse.json({ error: ON_LEAVE_POSTING_MESSAGE, code: "ON_LEAVE" }, { status: 403 });
    }

    // Only load a subject this faculty member is currently (not historically)
    // assigned to teach — prevents loading an arbitrary assignment's roster.
    if (!assignmentSnap.exists) {
      return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
    }
    const assignment = assignmentSnap.data() as TeachingAssignment;
    // A CRT period (lib/crt): taken by the person it was given to, who may be supporting staff. A supporting-staff login
    // can post nothing else.
    const crt = assignment.crt === true;
    if (session.role === "COLLEGE_STAFF" && !(crt && assignment.markerUid === session.uid)) {
      return NextResponse.json({ error: "You are not assigned to teach this subject" }, { status: 403 });
    }
    // teachingAssignments.facultyId is the facultyMembers doc id, not the
    // login uid (see resolveFacultyMemberId) — resolve before comparing.
    if (assignment.isPast) {
      return NextResponse.json({ error: "You are not assigned to teach this subject" }, { status: 403 });
    }
    // Not the assignment's own faculty - only other legitimate path is an
    // approved leave substitute covering this exact slot on this exact date
    // (see resolveSubstituteSlotsForDate's own doc-comment - the
    // substitution is never written onto the assignment/slot doc itself, so
    // it has to be resolved fresh here).
    let substituteFor: { originalFacultyId: string; originalFacultyName: string } | null = null;
    if (assignment.facultyId !== facultyMemberId) {
      const substituted = await resolveSubstituteSlotsForDate(db, session.collegeId, facultyMemberId, date, { fresh: true });
      if (substituted.size > 0) {
        const assignmentSlotsSnap = await collegeRef.collection("timetableSlots")
          .where("assignmentId", "==", assignmentId).get();
        const matched = assignmentSlotsSnap.docs.find((d) => substituted.has(d.id));
        if (matched) substituteFor = substituted.get(matched.id) ?? null;
        // A period the absent faculty had taken over through Adjust a Class sits on the colleague's slot, not on one
        // of this assignment's (lib/leave/substituteTeaching.ts).
        substituteFor ??= (await substituteDay(db, session.collegeId, facultyMemberId, date, { fresh: true }))
          .attendanceOnly.find((s) => s.assignmentId === assignmentId && s.coverFor)?.coverFor ?? null;
      }
      // A lab a colleague handed over through Adjust a Class is marked under the colleague's lab and batch, attendance only.
      if (!substituteFor) {
        const leg = (await classAdjustmentLegsOn(db, session.collegeId, date, { fresh: true }))
          // A handed-over Honors / Minor period is marked under the giver's assignment too.
          .find((l) => (l.giverLab || !!l.elective?.groupId.startsWith("prog_")) && l.toFacultyId === facultyMemberId && l.fromAssignmentId === assignmentId);
        if (leg) substituteFor = { originalFacultyId: leg.fromFacultyId, originalFacultyName: leg.fromFacultyName };
      }
      if (!substituteFor) {
        return NextResponse.json({ error: "You are not assigned to teach this subject" }, { status: 403 });
      }
    }

    // A Honors / Minor class: one sheet for its students of every section, kept apart (lib/programmes/marking.ts).
    if (isProgramme(assignment as { programme?: unknown })) {
      const open = await openProgrammePeriod(db, session, {
        classId: String((assignment as { electiveGroupId?: string }).electiveGroupId ?? ""), batch: (assignment as { electiveBatch?: string }).electiveBatch, date, periodNumber: Number(body.periodNumber),
        lateMark: lateMarkIn, offline: parseOfflineMark(body.offline, new Date()),
      });
      if ("error" in open) return NextResponse.json({ error: open.error, code: open.code }, { status: open.status });
      // A class of an earlier day was opened: its Missed Classes entry now shows "Draft saved".
      if (date < istDateKey(new Date())) await dropLateMarkCache(session.collegeId, session.uid);
      return NextResponse.json({ session: open.session });
    }

    // Two independent teachingAssignments shapes (see TeachingAssignment):
    // course/section-scoped ones link to a real Section doc; semester-scoped
    // ones (HOD's "Teaching Assignments" page) only carry a free-text section
    // name, with no Section doc and no course "year" to resolve. Department,
    // section name and year are read from the SECTION DOC itself whenever one
    // exists - the canonical record - rather than the assignment's own
    // (denormalized, can drift after a section is edited) copies, so this
    // roster query can never disagree with the Faculty Attendance Report's
    // section-tile count, which resolves the same way (see
    // lib/students/sectionRoster.ts).
    let sectionId: string | undefined;
    let department: string;
    let sectionName: string;
    let year: number | undefined;
    let courseId: string | undefined;
    // Which of the two independent TeachingAssignment shapes' own semester
    // field actually applies - course/section-scoped rows carry
    // `timetableSemester` (CourseYearTiming-derived); the legacy semester-
    // scoped shape carries `semester` directly (see TeachingAssignment's own
    // doc-comments, types/teaching.ts). Stamped onto the attendance session
    // below so Section Attendance Report's own semester filter - which
    // already reads StudentAttendanceSession.semester - has something real
    // to filter on, instead of every session being permanently unscoped.
    const semester = assignment.sectionId ? assignment.timetableSemester : assignment.semester;

    let inchargeName: string | undefined;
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
      inchargeName = section.facultyInchargeName;
      // A holiday given to this class's year / branch only (lib/college/holidayScope.ts).
      const sectionOff = (await sectionsOffOn(db, session.collegeId, date, [assignment.sectionId])).get(assignment.sectionId);
      if (sectionOff) {
        return NextResponse.json({ error: lateMarkIn ? `No classes that day for this class - ${sectionOff}.` : `No classes today for this class - ${sectionOff}.` }, { status: 403 });
      }
    } else {
      const sec = assignment.section?.trim();
      if (!sec) {
        return NextResponse.json({ error: "This assignment has no section configured — contact your HOD to fix the teaching assignment" }, { status: 400 });
      }
      department = assignment.department;
      sectionName = sec;
    }

    const now = new Date();

    // Resolved BEFORE the session doc id is built (not after) because the id
    // itself is keyed by period number - see below. Also gates everything
    // past this point (creating a session, or reconciling a DRAFT's roster)
    // on the PUBLISHED timetable actually having this faculty member
    // teaching this exact assignment right now, same as before. Mirrors the
    // check the PATCH route re-runs before actually saving marks, so a
    // request can't be replayed/crafted for a period that hasn't started yet
    // or has already ended.
    const requestedPeriod = Number.isInteger(body.periodNumber) ? body.periodNumber : undefined;
    let windowCheck = await checkFacultyPeriodWindow(db, session.collegeId, facultyMemberId, assignmentId, date, now, requestedPeriod);
    // Not inside its own period window: an HOD/Incharge may have opened this lab
    // assignment for the faculty on this date (see lib/studentAttendance/labAllocation.ts).
    let viaAllocation = false;
    if (!windowCheck.ok) {
      const allocated = await checkAllocatedAccess(db, session.collegeId, facultyMemberId, assignmentId, date, requestedPeriod);
      if (allocated.ok) { windowCheck = allocated; viaAllocation = true; }
    }
    // Marked on the phone with no internet and synced later (Mark Attendance offline queue): accepted from the
    // period's start until the end of that day, for the period the phone marked; flagged on the session.
    const offline = parseOfflineMark(body.offline, now);
    if (!windowCheck.ok && offline && requestedPeriod != null) {
      windowCheck = await checkFacultyPeriodWindow(db, session.collegeId, facultyMemberId, assignmentId, date, now, requestedPeriod, { untilEndOfDay: true });
    }
    // Late Marking: only once the usual window has closed (an open period is marked the usual way).
    let lateMark: { reason: string; openedAt: string; notCheckedIn?: boolean } | null = null;
    if (!windowCheck.ok && lateMarkIn) {
      const late = await checkLatePeriod(db, session.collegeId, { uid: session.uid, facultyMemberId }, assignmentId, date, requestedPeriod, now);
      if (!late.ok) return NextResponse.json({ error: late.message, code: "LATE_MARK_REFUSED" }, { status: 403 });
      windowCheck = { ok: true, slot: late.slot, startTime: late.startTime, endTime: late.endTime };
      lateMark = { reason: lateMarkIn.reason, openedAt: now.toISOString(), ...(late.notCheckedIn ? { notCheckedIn: true } : {}) };
    }
    if (!windowCheck.ok) {
      return NextResponse.json({ error: periodWindowMessage(windowCheck) }, { status: 403 });
    }
    // Check-in for classes (per college, lib/attendance/checkInRule.ts): marked only on a day the faculty member is
    // present. A lab an HOD / Incharge allocated for an earlier date is that HOD's call, not judged here.
    // Supporting staff have no faculty check-in to judge.
    if (!(viaAllocation && date < istDateKey(now)) && session.role !== "COLLEGE_STAFF") {
      const gate = await checkMarkGate(db, session.collegeId, { uid: session.uid, role: session.role }, date,
        lateMark ? "LATE" : offline ? "OFFLINE" : "LIVE", { startTime: windowCheck.startTime }, now);
      if (!gate.ok) return NextResponse.json({ error: gate.message, code: gate.code }, { status: 403 });
    }
    // A period taken over through "Adjust / Swap a Class" (lib/classAdjustments): taught as the taker's own subject.
    const adjustedFrom = (windowCheck.slot as { adjustedFrom?: AdjustedFrom }).adjustedFrom ?? null;
    // A lab's faculty take it on their own dates (set by the section's faculty incharge); a
    // covering substitute, an adjusted class or an HOD allocation is not bound by them.
    if (!viaAllocation && !substituteFor && !adjustedFrom) {
      const windows = await loadLabWindows(db, session.collegeId, [{ sectionId, subjectId: assignment.subjectId }]);
      if (!facultyActiveOn(windows, sectionId, assignment.subjectId, assignment.facultyId, date)) {
        return NextResponse.json({ error: LAB_NOT_YOURS_MESSAGE }, { status: 403 });
      }
    }
    const periodNumber = windowCheck.slot.periodNumber;
    // A period they asked a colleague to take, not answered yet (lib/classAdjustments/pendingSent.ts).
    const waiting = pendingSentFor(await loadPendingSent(db, session.collegeId, facultyMemberId, date), periodNumber, { assignmentIds: [assignmentId] });
    if (waiting) return NextResponse.json({ error: pendingSentMessage(waiting), code: "ADJUSTMENT_PENDING" }, { status: 409 });

    // One session per (assignment, date, period) — NOT just (assignment,
    // date). The same faculty/section/subject can occupy consecutive
    // TimetableSlot periods on the same day (e.g. Period 1 then Period 2 of
    // the same assignment); each must be its own independent attendance
    // record, never carried forward or shared, so the period number
    // resolved above (the published timetable's own identifier for "which
    // class session this is") is part of the id itself. A doc saved before
    // this field existed sits at the old `${assignmentId}_${date}` id, which
    // is simply never looked up again - orphaned, not migrated, same as
    // this codebase's other doc-id scheme changes.
    const id = `${assignmentId}_${date}_${periodNumber}`;
    // A CRT session lives apart from the class sessions, so nothing that counts attendance ever reads it (lib/crt/mirror.ts).
    const ref = collegeRef.collection(crt ? CRT_COLLECTION : "studentAttendance").doc(id);

    // A split lab period (TimetableSlot.labBatch set) only rosters the
    // students carrying the matching StudentRecord.labBatch - each batch's
    // own faculty marks only their own half of the section (see
    // sectionRoster.ts). An ordinary period has no labBatch, so this is a
    // no-op and the roster is the whole section.
    // ...unless the section's faculty incharge set this lab to "no batch" - then the whole section attends together.
    const labBatch = effectiveLabBatch(
      windowCheck.slot.labBatch, await loadLabBatchModes(db, session.collegeId, [{ sectionId, subjectId: assignment.subjectId }]),
      sectionId, assignment.subjectId, assignment.facultyId, windowCheck.slot.batchPinned, windowCheck.slot,
    );

    // Another lab of this section in the same period while this period has no lab batch: every faculty would mark
    // the whole section and the period would count twice. Refused until the class in-charge divides the section into
    // lab batches; the same lab shared by several faculty is marked once (lib/studentAttendance/labClash.ts).
    // A Counselling period: every counsellor of the section marks their OWN students in the same period, so neither the
    // lab-clash nor the shared-class rules apply (lib/counselling).
    const counsellorUid = assignment.counselling === true && assignment.counsellorUid ? assignment.counsellorUid : undefined;
    if (!labBatch && sectionId && !counsellorUid && !crt) {
      const covered = (windowCheck.slot as CoverSlot).handedOverFrom;
      const clash = await findLabClash(db, session.collegeId, windowCheck.slot, date,
        adjustedFrom?.fromFacultyId ?? covered?.facultyId, adjustedFrom?.fromSubjectName ?? covered?.subjectName);
      if (clash.length > 0) {
        return NextResponse.json({ error: labClashMessage(sectionName, clash, inchargeName), code: "LAB_BATCHES_NEEDED" }, { status: 409 });
      }
    }
    // CRT held on its own (no subject under it) by several faculty is one class: the first to submit counts for the students.
    if (crt && sectionId && !assignment.hostAssignmentId) {
      const counted = await collegeRef.collection("studentAttendance").doc(crtOwnSessionId(sectionId, date, windowCheck.slot.periodNumber)).get();
      if (counted.exists && counted.get("status") === "SUBMITTED" && counted.get("assignmentId") !== assignmentId) {
        return NextResponse.json({ error: `CRT for ${sectionName} in this period was already marked by ${String(counted.get("facultyName") ?? "a colleague")}.`, code: "ALREADY_MARKED" }, { status: 409 });
      }
    }
    // A CRT period shares the cell with the regular subject on purpose, so it is never "the same class" as the subject.
    if (sectionId && !counsellorUid && !crt) {
      const opened = await collegeRef.collection("studentAttendance")
        .where("sectionId", "==", sectionId).where("date", "==", date).where("periodNumber", "==", windowCheck.slot.periodNumber)
        .select("assignmentId", "subjectId", "labBatch", "facultyName", "subjectName").limit(10).get();
      // The same lab shared by several faculty for the whole section - or for the same lab batch - is one class:
      // whoever opened it first marks it (a second copy would count the period twice for those students).
      // Batches of one elective are separate classes (each has its own students and faculty), never "the same class".
      const other = (assignment as { electiveBatch?: string }).electiveBatch ? undefined : opened.docs.find((d) => d.get("assignmentId") !== assignmentId && d.get("subjectId") === assignment.subjectId
        && String(d.get("labBatch") ?? "") === (labBatch ?? ""));
      // A colleague's sheet nobody has marked (only opened) does not own the class: it is removed so the person meant
      // to mark can open it (the leave substitute / the other co-teacher). A sheet with any mark stays theirs.
      const takenOver = other ? await takeOverUntouchedDraft(other.ref, now) : false;
      if (other && !takenOver) {
        const who = labBatch ? `${sectionName} (${labBatch})` : sectionName;
        return NextResponse.json({ error: sharedSessionMessage(String(other.get("subjectName") ?? ""), who, String(other.get("facultyName") ?? "")), code: "ALREADY_MARKED" }, { status: 409 });
      }
    }

    // Resolve the roster BEFORE starting the transaction: the DRAFT-reconcile
    // branch (existing status === DRAFT) merges the incoming student list into
    // the stored entries, and the shape below also maps over it, so both have
    // to see it outside the transaction (tx.get cannot query).
    // sortStudentsForList, not rollNumber.localeCompare: a student imported
    // without a Regd. No sorts last by name instead of throwing here and
    // making the whole class impossible to take attendance for.
    // Roster, academic year and the on-duty day are independent reads: fetched
    // together (the roster is the long pole, the other two ride along for free).
    const [rosterDocs, academicYear, onDutyDay] = await Promise.all([
      fetchSectionStudentsCached(collegeRef, { department, sectionName, year, courseId, labBatch, ...(counsellorUid ? { counsellorUid } : {}) }),
      resolveAcademicYearForDate(db, session.collegeId, date, now),
      loadOnDutyDay(db, session.collegeId, date),
    ]);
    // A student whose Date of Joining is later than this class's date is not on its list (attendance counts from DOJ).
    // An elective period (Open / Professional) lists only the students enrolled in this subject.
    const enrolled = await enrolledStudentIds(db, session.collegeId, {
      subjectId: assignment.subjectId, academicYear, semester: assignment.sectionId ? assignment.timetableSemester : assignment.semester,
      batch: (assignment as { electiveBatch?: string }).electiveBatch,
    });
    const students = onlyEnrolled(sortStudentsForList(rosterDocs), enrolled).filter((st) => joinedBy(st, date));
    if (students.length === 0 && enrolled) {
      return NextResponse.json({ error: NO_ENROLLED_MESSAGE, code: "NO_ENROLLED_STUDENTS" }, { status: 400 });
    }
    if (students.length === 0) {
      return NextResponse.json({ error: counsellorUid
        ? "None of your Counselling students are in this section now. Ask your HOD to check the counsellor assignments."
        : "No students are on this class's roster (check the section and, for a lab, the lab batch). Contact your HOD." }, { status: 400 });
    }

    // Which academic year this session belongs to - a Section is a year-slot a
    // new cohort occupies each year, so reports select sessions by it (audit
    // F-24). Sessions written before this existed carry none and are placed by
    // their date when read.
    // Students who are officially away for this period (an approved permission,
    // an event, ...) arrive already marked ON_DUTY: one document read for the
    // whole college-day, however many students are away. Resolved here, outside
    // the transaction, like the roster itself.
    // Wrap the whole DRAFT-create in a transaction so a concurrent
    // submission can't silently discard an in-flight roster merge. The
    // roster itself is fetched outside the transaction (two collection
    // queries via fetchSectionStudents cannot be done via tx.get), but the
    // read + merge + write of the studentAttendance doc is atomic.
    let resultSession: StudentAttendanceSession & { id: string };
    let resultStatus: number | undefined;
    let countedChange = false;
    await db.runTransaction(async (tx) => {
      countedChange = false; // a retried transaction starts clean
      const existingSnap = await tx.get(ref);
      if (existingSnap.exists) {
        const existing = existingSnap.data() as StudentAttendanceSession;
        if (existing.status === "SUBMITTED") {
          // A gate pass lock saved on this sheet that no longer holds (the pass was withdrawn / revoked after it was
          // submitted): lift it so the row can be corrected. Costs nothing - the on-duty day is already loaded.
          const lifted = liftStaleGatePassLocks(existing.entries, onDutyDay, periodNumber, true);
          if (lifted) {
            const presentNow = presentCountOf(lifted);
            tx.update(ref, { entries: lifted, presentCount: presentNow, updatedAt: now });
            if (!crt) applyTallyDeltaInTx(tx, db, session.collegeId, existing, { ...existing, entries: lifted });
            countedChange = !crt;
            resultSession = { ...existing, id, entries: lifted, presentCount: presentNow } as StudentAttendanceSession & { id: string };
            resultStatus = 200;
            return;
          }
          resultSession = { ...existing, id } as StudentAttendanceSession & { id: string };
          resultStatus = 200;
          return;
        }
        // DRAFT reconcile — preserve marks for still-present students
        const existingByStudent = new Map(existing.entries.map((e) => [e.studentId, e]));
        const entries: StudentAttendanceEntry[] = applyOnDutyToEntries(students.map((s) => {
          const prior = existingByStudent.get(s.id);
          // A gate pass lock stored in this draft that no longer holds (the pass was withdrawn / revoked after the draft
          // was opened - e.g. a continuous lab block opened together): back to what it held before the lock. This also
          // repairs a draft whose release did not run. Free: the day's on-duty document is already loaded above.
          const lockLifted = !!prior?.locked && coverOf(onDutyDay?.byStudent[s.id], periodNumber) === null;
          return {
            studentId: s.id,
            rollNumber: s.rollNumber,
            name: s.name,
            status: lockLifted ? (prior?.previousStatus ?? null) : (prior?.status ?? null),
            // Keep what an ON_DUTY entry remembered, so a withdrawal can restore it.
            ...(!lockLifted && prior?.previousStatus !== undefined ? { previousStatus: prior.previousStatus } : {}),
            ...(s.status === "DETAINED" ? { detained: true as const } : {}),
          };
        }), onDutyDay, periodNumber);
        const presentCount = presentCountOf(entries);
        // Self-heals a draft created before `semester` started being stamped
        // (existing.semester == null) - never overwrites one already set.
        const semesterFix = existing.semester == null && semester != null ? { semester } : {};
        // Same self-heal for the academic year (never overwrites one already set).
        const academicYearFix = existing.academicYear == null ? { academicYear } : {};
        // This caller passed the assignment / substitute check above, so a DRAFT that another
        // person opened (assignment reassigned, or the covering faculty and the original both
        // opening the period) becomes theirs; otherwise PATCH would refuse them (403) and the
        // period would stay stuck until the Dept Office corrects it.
        let ownerFix: Record<string, unknown> = {};
        if (existing.facultyId !== session.uid) {
          let name = assignment.facultyName ?? "";
          if (substituteFor) {
            const subFacSnap = await tx.get(collegeRef.collection("facultyMembers").doc(facultyMemberId));
            if (subFacSnap.exists) name = facultyDisplayName(subFacSnap.data() as FacultyMember);
          }
          ownerFix = {
            facultyId: session.uid,
            facultyName: name,
            substituteForFacultyId: substituteFor ? substituteFor.originalFacultyId : FieldValue.delete(),
            substituteForFacultyName: substituteFor ? substituteFor.originalFacultyName : FieldValue.delete(),
            attendanceOnly: substituteFor ? true : FieldValue.delete(),
          };
        }
        // Opened during its window and left as a draft, now finished through Late Marking: stamp it (once).
        const lateFix = lateMark && !existing.lateMark ? { lateMark } : {};
        // The lab batch in force now (it may have changed since the draft was opened): the list above is already
        // for it, so the draft's own label follows.
        const batchFix = (existing.labBatch ?? "") !== (labBatch ?? "") ? { labBatch: labBatch ?? FieldValue.delete() } : {};
        tx.update(ref, {
          ...ownerFix,
          ...lateFix,
          ...batchFix,
          entries,
          totalStudents: entries.length,
          presentCount,
          updatedAt: now,
          ...semesterFix,
          ...academicYearFix,
        });
        resultSession = {
          ...existing, id, entries, totalStudents: entries.length, presentCount, updatedAt: now as unknown as StudentAttendanceSession["updatedAt"], ...semesterFix, ...academicYearFix, ...lateFix,
          ...(ownerFix.facultyId ? { facultyId: session.uid, facultyName: ownerFix.facultyName as string } : {}),
        } as unknown as StudentAttendanceSession & { id: string };
        resultStatus = 200;
        return;
      }

      const entries: StudentAttendanceEntry[] = applyOnDutyToEntries(
        students.map((s) => ({ studentId: s.id, rollNumber: s.rollNumber, name: s.name, status: null, ...(s.status === "DETAINED" ? { detained: true as const } : {}) })),
        onDutyDay,
        periodNumber
      );
      let facultyNameToStore = assignment.facultyName ?? "";
      if (substituteFor) {
        const subFacSnap = await collegeRef.collection("facultyMembers").doc(facultyMemberId).get();
        if (subFacSnap.exists) facultyNameToStore = facultyDisplayName(subFacSnap.data() as FacultyMember);
      }
      const attendanceSession = {
        collegeId: session.collegeId,
        department,
        assignmentId,
        ...(sectionId ? { sectionId } : {}),
        sectionName,
        ...(year != null ? { year } : {}),
        ...(semester != null ? { semester } : {}),
        academicYear,
        subjectId: assignment.subjectId,
        subjectName: assignment.subjectName,
        subjectCode: assignment.subjectCode,
        facultyId: session.uid,
        facultyName: facultyNameToStore,
        // A leave substitute in a section they don't teach marks attendance only (lib/leave/substituteTeaching.ts).
        ...(substituteFor ? { substituteForFacultyId: substituteFor.originalFacultyId, substituteForFacultyName: substituteFor.originalFacultyName, attendanceOnly: true } : {}),
        ...(adjustedFrom ? { classAdjustment: adjustedFrom } : {}),
        date,
        periodNumber: windowCheck.slot.periodNumber,
        ...(labBatch ? { labBatch } : {}),
        ...(counsellorUid ? { counselling: true, counsellorUid } : {}),
        // Topic CRT; it never counts on its own (lib/crt) - the subject's session carries the marks when they mirror.
        ...(crt ? { crt: true } : {}),
        status: "DRAFT" as const,
        entries,
        totalStudents: entries.length,
        presentCount: 0,
        classNotes: crt ? "CRT" : "",
        submittedAt: null,
        createdAt: now,
        updatedAt: now,
        ...(offline ? { markedOffline: offlineStamp(offline, now) } : {}),
        ...(lateMark ? { lateMark } : {}),
      };
      tx.set(ref, attendanceSession);
      resultSession = { id, ...attendanceSession } as unknown as StudentAttendanceSession & { id: string };
      resultStatus = 201;
    });

    // A submitted period of an earlier day was corrected: the Students overview keeps the days before today.
    if (countedChange) expireAttendanceHistory(session.collegeId, [date]);

    // Warn-only (not enforced): another assignment already has a session for this very class and
    // period, so both would count as held. Logged so the data can be checked before enforcing.
    if (resultStatus === 201 && sectionId && !crt) {
      try {
        const clash = await collegeRef.collection("studentAttendance")
          .where("sectionId", "==", sectionId).where("date", "==", date).where("periodNumber", "==", periodNumber).limit(5).get();
        const others = clash.docs.filter((d) => d.id !== id && (d.data() as { labBatch?: string }).labBatch === (labBatch || undefined));
        if (others.length > 0) console.warn("[student-attendance duplicate-period]", { id, sectionId, date, periodNumber, others: others.map((d) => d.id) });
      } catch (err) {
        console.warn("[student-attendance duplicate-period check failed]", err);
      }
    }

    // A class of an earlier day was opened: the person's stored Missed Classes are dropped (lateMarkServer).
    if (date < istDateKey(new Date())) await dropLateMarkCache(session.collegeId, session.uid);
    return NextResponse.json({ session: resultSession! }, { status: resultStatus as unknown as number });

  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

/** Deletes `ref` when it is still a colleague's untouched draft (checked again inside the transaction). */
async function takeOverUntouchedDraft(ref: FirebaseFirestore.DocumentReference, now: Date): Promise<boolean> {
  return ref.firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return true;
    if (!isUntouchedDraft(snap.data() as Parameters<typeof isUntouchedDraft>[0], now)) return false;
    tx.delete(ref);
    return true;
  });
}
