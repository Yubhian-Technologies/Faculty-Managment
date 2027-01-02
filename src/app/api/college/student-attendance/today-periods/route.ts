export const dynamic = "force-dynamic";

import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import { NextResponse } from "next/server";
import { draftIsForOtherBatch } from "@/lib/studentAttendance/draftBatch";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { CRT_COLLECTION } from "@/lib/crt/mirror";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { getNoClassReason, sectionsOffOn, timetableDayFor } from "@/lib/studentAttendance/classDay";
import { MID_EXAM_REASON } from "@/lib/midTimetable/examDays";
import { loadFacultySlots } from "@/lib/timetable/facultySlots";
import { UNAVAILABLE_MESSAGES } from "@/lib/timetable/currentPeriod";
import { facultyDayPeriods, todayMarkState } from "@/lib/attendance/checkInRuleServer";
import { dateInRanges, loadFacultyAllocations } from "@/lib/studentAttendance/labAllocation";
import { applyOnDutyToEntries, gateLeaveKey, healStaleGatePassLocks, loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import { fetchSectionStudentsCached } from "@/lib/students/sectionRosterCache";
import { enrolledStudentIds, onlyEnrolled } from "@/lib/openElectives/rosterFilter";
import { electivePeriodsFrom, isElectiveSlot, type DayPeriodLike } from "@/lib/openElectives/groupPeriods";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { isProgramme } from "@/lib/programmes/rules";
import { programmeTodayPeriods, type ProgrammeDayPeriod } from "@/lib/programmes/marking";
import { periodsHeldBySubstitute } from "@/lib/leave/heldBySubstitute";
import { classKey, coveredCounsellingKeys, findSharedSubmittedSession, loadSubmittedForSectionsOnDate } from "@/lib/studentAttendance/labClash";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { joinedBy } from "@/lib/studentAttendance/joiningDate";
import type { Section, StudentAttendanceEntry, StudentAttendanceSession, TeachingAssignment } from "@/types";

// "Today" for attendance purposes is the college's calendar day (IST, Asia/Kolkata),
// not the UTC day the deployment host happens to run in. `todayStrIST()` is the
// date that must be compared against the stored `date` field and passed to
// getFacultyPeriodsForDate - a UTC-based "today" would silently return an empty
// list for hours in the IST morning/evening boundary and would also produce a
// false "no periods" result for the day the host crosses midnight UTC.
function todayStrIST(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const v = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)!.value;
  return `${v("year")}-${v("month")}-${v("day")}`;
}

function toMinutes(hhmm: string): number {
  // A period whose timing can't be resolved has no time: sorted last, never open.
  if (!hhmm) return Number.MAX_SAFE_INTEGER;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function collegeNowMinutes(): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const v = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)!.value;
  return Number(v("hour")) * 60 + Number(v("minute"));
}

// The faculty's own lab allocations, as the date picker on Mark Attendance needs them.
function allocationSummaries(allocations: Awaited<ReturnType<typeof loadFacultyAllocations>>) {
  return allocations.map((a) => ({
    assignmentId: a.assignmentId, subjectName: a.subjectName, subjectCode: a.subjectCode,
    courseName: a.courseName, year: a.year, sectionName: a.sectionName, ranges: a.ranges,
  }));
}

// Returns ALL periods for today for this faculty, with isOpen gate computed server-side.
// isOpen = now in [start,closeTime) IST (closeTime = the year's college end time) and date is today. Session is fetched if exists (DRAFT/SUBMITTED) for display.
// This is a READ path — does NOT enforce window for reads (closed rows are shown read-only + "Contact Dept Office").
export async function GET(request: Request) {
  try {
    // COLLEGE_STAFF (supporting staff) see only the CRT periods given to them - no other slot carries their id.
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF");
    const db = getAdminDb();
    const facultyMemberId = await resolveSlotOwnerId(db, session.collegeId, session.uid);
    if (!facultyMemberId) {
      return NextResponse.json({ date: todayStrIST(), periods: [] });
    }
    const today = todayStrIST();
    const nowMinutes = collegeNowMinutes();
    // `?date=` is honoured only for a past date inside a lab allocation of this
    // faculty member (see lib/studentAttendance/labAllocation.ts); anything else
    // is today.
    const dateParam = new URL(request.url).searchParams.get("date");
    const allocations = await loadFacultyAllocations(db, session.collegeId, facultyMemberId);
    const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dateParam < today && allocations.some((a) => dateInRanges(dateParam, a.ranges))
      ? dateParam
      : today;
    const isToday = date === today;
    const [closedReason, allSlots, checkIn] = await Promise.all([
      getNoClassReason(db, session.collegeId, date),
      // The same list the check-out rule reads (lib/attendance/checkInRuleServer.ts): the timetable of the day, labs
      // only on the faculty's own lab dates, plus labs an HOD / Incharge allocated (a past date = only those).
      facultyDayPeriods(db, session.collegeId, facultyMemberId, date, { isToday, allocations, includeOverlays: true }),
      // Check-in for classes (per college): whether marking is open today - the page's banner; the routes enforce it.
      isToday && session.role !== "COLLEGE_STAFF" ? todayMarkState(db, session.collegeId, { uid: session.uid, role: session.role }) : Promise.resolve({ required: false as const }),
    ]);
    // An elective batch has a normal slot in every section it sits in, but it is marked as ONE list (the Elective Classes
    // card, `electivePeriods` below) - so those per-section slots are not listed again here.
    const slots = allSlots.filter((s) => !isElectiveSlot(s.slot as { electiveGroupId?: string; electiveBatch?: string }));
    // Office-Only Faculty (lib/faculty/officeOnly.ts) have no classes - say so instead of "No class assigned".
    const noWork = slots.length === 0 ? await officeOnlyBlock(db, session.collegeId, { facultyId: facultyMemberId }) : null;
    if (noWork) {
      const noClassReason = noWork.includes("is Office-Only") ? "you are Office-Only Faculty (College Office) and have no classes" : "your faculty group has no classes";
      return NextResponse.json({ date, periods: [], allocations: allocationSummaries(allocations), noClassReason });
    }
    // Holiday / summer break / non-working day: nothing to mark today.
    if (closedReason) return NextResponse.json({ date, periods: [], allocations: allocationSummaries(allocations), noClassReason: closedReason });

    const collegeRef = db.collection("colleges").doc(session.collegeId);
    // All of today's classes closed for Mid exams: say so, not just an empty list.
    if (slots.length === 0) {
      const day = timetableDayFor(date);
      const own = day ? (await loadFacultySlots(db, session.collegeId, facultyMemberId)).filter((s) => s.day === day) : [];
      const off = await sectionsOffOn(db, session.collegeId, date, own.map((s) => s.sectionId));
      if ([...off.values()].includes(MID_EXAM_REASON)) {
        return NextResponse.json({ date, periods: [], allocations: allocationSummaries(allocations), noClassReason: MID_EXAM_REASON });
      }
    }

    // One batched read for the assignment docs and one for today's sessions,
    // instead of a sequential get() per assignment and per period.
    const assignmentIds = [...new Set(slots.map((s) => s.slot.assignmentId))];
    const assignMap = new Map<string, TeachingAssignment>();
    if (assignmentIds.length > 0) {
      const snaps = await db.getAll(...assignmentIds.map((id) => collegeRef.collection("teachingAssignments").doc(id)));
      for (const snap of snaps) if (snap.exists) assignMap.set(snap.id, snap.data() as TeachingAssignment);
    }
    const sessionIds = slots.map((s) => `${s.slot.assignmentId}_${date}_${s.slot.periodNumber}`);
    const sessionMap = new Map<string, StudentAttendanceSession & { id: string }>();
    if (sessionIds.length > 0) {
      // A CRT period's session lives in its own collection (lib/crt/mirror.ts).
      const snaps = await db.getAll(...slots.map((s, i) => collegeRef.collection(isOverlaySlot(s.slot) ? CRT_COLLECTION : "studentAttendance").doc(sessionIds[i])));
      for (const snap of snaps) {
        if (snap.exists) sessionMap.set(snap.id, { ...(snap.data() as StudentAttendanceSession), id: snap.id });
      }
      // A sheet opened while a gate pass held a period keeps that lock in its rows; if the pass was withdrawn or revoked
      // since (a continuous lab block opens all its periods together), lift it. No extra read unless a sheet is locked.
      for (const s of await healStaleGatePassLocks(db, session.collegeId, date, [...sessionMap.values()])) sessionMap.set(s.id, s);
    }

    // A lab the section's faculty incharge set to "no batch" shows (and rosters) as the whole section.
    const labModes = await loadLabBatchModes(db, session.collegeId, slots.map((s) => ({ sectionId: s.slot.sectionId, subjectId: s.slot.subjectId })));
    const unsubmittedSectionIds = slots
      .filter((s) => !isOverlaySlot(s.slot) && sessionMap.get(`${s.slot.assignmentId}_${date}_${s.slot.periodNumber}`)?.status !== "SUBMITTED" && !!s.slot.sectionId && !(s.slot as { electiveBatch?: string }).electiveBatch)
      .map((s) => s.slot.sectionId!);
    const sharedSubmitted = await loadSubmittedForSectionsOnDate(db, session.collegeId, unsubmittedSectionIds, date);
    // Match co-faculty SUBMITTED sessions and fetch their full docs (read-only) so both faculty can view the attendance.
    const sharedBySlotId = new Map<string, { id: string; facultyName: string }>();
    const counsellingCover = coveredCounsellingKeys(slots);
    for (const { slot } of slots) {
      const id = `${slot.assignmentId}_${date}_${slot.periodNumber}`;
      if (sessionMap.get(id)?.status === "SUBMITTED" || counsellingCover.has(classKey(slot)) || isOverlaySlot(slot)) continue;
      const labBatch = effectiveLabBatch(slot.labBatch, labModes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot) ?? null;
      const shared = findSharedSubmittedSession({
        assignmentId: slot.assignmentId,
        subjectId: slot.subjectId,
        sectionId: slot.sectionId,
        periodNumber: slot.periodNumber,
        labBatch,
        electiveBatch: (slot as { electiveBatch?: string }).electiveBatch,
      }, sharedSubmitted);
      if (shared) {
        sharedBySlotId.set(id, {
          id: `${shared.assignmentId}_${date}_${shared.periodNumber}`,
          facultyName: shared.facultyName || "another faculty member",
        });
      }
    }
    const sharedDocIds = [...new Set([...sharedBySlotId.values()].map((x) => x.id).filter((docId) => !sessionMap.has(docId)))];
    if (sharedDocIds.length > 0) {
      const sharedSnaps = await db.getAll(...sharedDocIds.map((docId) => collegeRef.collection("studentAttendance").doc(docId)));
      const loadedShared: (StudentAttendanceSession & { id: string })[] = [];
      for (const snap of sharedSnaps) {
        if (snap.exists) {
          const item = { ...(snap.data() as StudentAttendanceSession), id: snap.id };
          sessionMap.set(snap.id, item);
          loadedShared.push(item);
        }
      }
      for (const s of await healStaleGatePassLocks(db, session.collegeId, date, loadedShared)) sessionMap.set(s.id, s);
    }
    // A class a leave substitute holds is theirs to mark: not listed for the person covered. One already submitted
    // under this person's subject (an attendance-only cover) stays, to view.
    const held = await periodsHeldBySubstitute(db, session.collegeId, facultyMemberId, date, allSlots.map((s) => s.slot));
    const listedSlots = slots.filter(({ slot }) => {
      if (!held.has(slot.id)) return true;
      const id = `${slot.assignmentId}_${date}_${slot.periodNumber}`;
      return sharedBySlotId.has(id) || sessionMap.get(id)?.status === "SUBMITTED";
    });
    const periods = await Promise.all(
      listedSlots.map(async ({ slot, startTime, endTime, closeTime, unavailableReason, allocated, ...rest }) => {
        const adjustedFrom = "adjustedFrom" in rest ? rest.adjustedFrom : undefined;
        const id = `${slot.assignmentId}_${date}_${slot.periodNumber}`;
        const shared = sharedBySlotId.get(id);
        const nowBatch = effectiveLabBatch(slot.labBatch, labModes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot) ?? null;
        const stored = shared ? (sessionMap.get(shared.id) ?? null) : (sessionMap.get(id) ?? null);
        // A DRAFT opened under another lab batch (the class in-charge changed which batch this lab takes after it was
        // opened) holds the wrong students. It is not handed to the page as it is: the page then opens the period
        // again (POST), which re-reads the roster for the batch in force and keeps the marks of students still on it.
        const sess = !shared && draftIsForOtherBatch(stored, nowBatch) ? null : stored;
        // An allocated lab period is open all day on its allocated dates (unless already submitted by a co-faculty).
        const isOpen = !shared && (allocated || (!unavailableReason && nowMinutes >= toMinutes(startTime) && nowMinutes < toMinutes(closeTime)));
        // Where "now" sits against the period: not started yet, running, or over.
        const phase: "UPCOMING" | "OPEN" | "ENDED" = shared ? "ENDED" : isOpen ? "OPEN" : unavailableReason || nowMinutes < toMinutes(startTime) ? "UPCOMING" : "ENDED";
        const assignment = assignMap.get(slot.assignmentId);
        return {
          assignmentId: slot.assignmentId,
          periodNumber: slot.periodNumber,
          startTime,
          endTime,
          closeTime,
          unavailableMessage: unavailableReason && !allocated ? UNAVAILABLE_MESSAGES[unavailableReason] : null,
          department: slot.department,
          courseId: slot.courseId,
          courseName: assignment?.courseName ?? "",
          year: slot.year,
          sectionId: slot.sectionId,
          sectionName: assignment?.sectionName ?? slot.sectionId ?? "",
          subjectId: slot.subjectId,
          subjectName: slot.subjectName,
          classroom: slot.classroom ?? null,
          sessionId: id,
          session: sess,
          sessionStatus: shared ? "SUBMITTED" : (stored?.status ?? null),
          sharedSubmittedBy: shared ? shared.facultyName : null,
          isOpen,
          phase,
          labBatch: nowBatch,
          allocated,
          // Taken over from a colleague ("Adjust / Swap a Class") - shown on the period card.
          adjustedFrom: adjustedFrom ? { facultyName: adjustedFrom.fromFacultyName, subjectName: adjustedFrom.fromSubjectName, onLeave: adjustedFrom.adjustmentId === "LEAVE" } : null,
          // Leave substitute in a section they don't teach: attendance only (class work not needed).
          attendanceOnly: "attendanceOnly" in rest ? !!rest.attendanceOnly : false,
          // Campus Recruitment Training in this period (lib/crt): the page labels it and posts it as usual.
          crt: isOverlaySlot(slot),
        };
      })
    );

    // A period they asked a colleague to take, not answered yet: listed but not openable, with the reason.
    const pending = isToday ? await loadPendingSent(db, session.collegeId, facultyMemberId, date) : [];
    const holdIfWaiting = <T extends { assignmentId: string; periodNumber: number }>(row: T) => {
      const leg = pendingSentFor(pending, row.periodNumber, { assignmentIds: [row.assignmentId] });
      if (!leg || (row as { sessionStatus?: string | null }).sessionStatus === "SUBMITTED") return row;
      const message = pendingSentMessage(leg);
      return { ...row, isOpen: false, unavailableMessage: message, waitingMessage: message };
    };

    // Elective batches of today (students of several sections, one list): their own key, so the normal periods are
    // untouched. A failed read just omits them.
    const electivePeriods = isToday
      ? await electivePeriodsFrom(db, session.collegeId, allSlots.filter((s) => !held.has(s.slot.id) && !isProgramme(s.slot as { programme?: unknown })) as unknown as DayPeriodLike[], date, nowMinutes).catch((err) => { console.error("[today-periods] elective", err); return []; })
      : [];

    // Honors / Minor classes are ordinary rows here (one per class and period), with their own student list.
    const programmeRows = isToday
      ? await programmeTodayPeriods(
          db, session.collegeId,
          allSlots.filter((s) => !held.has(s.slot.id) && isProgramme(s.slot as { programme?: unknown })) as unknown as ProgrammeDayPeriod[],
          date, nowMinutes, new URL(request.url).searchParams.get("withRosters") === "1",
        )
      : [];

    // `?withRosters=1` (Mark Attendance, when it loads with internet): each of today's periods also
    // carries its student list, so the phone keeps a copy and the faculty can mark the class with no internet later.
    // Built the way opening a period builds it (the section's roster, the lab batch, today's on-duty students).
    if (isToday && new URL(request.url).searchParams.get("withRosters") === "1") {
      // Every period, opened or not: the same weekday next week falls back to this copy when it can't be loaded.
      const needing = periods;
      const sectionIds = [...new Set(needing.map((p) => assignMap.get(p.assignmentId)?.sectionId).filter((x): x is string => !!x))];
      const [sectionSnaps, onDutyDay] = await Promise.all([
        sectionIds.length ? db.getAll(...sectionIds.map((id) => collegeRef.collection("sections").doc(id))) : Promise.resolve([]),
        loadOnDutyDay(db, session.collegeId, date),
      ]);
      const sections = new Map(sectionSnaps.filter((x) => x.exists).map((x) => [x.id, x.data() as Section]));
      const collegeYear = await resolveCollegeAcademicYear(db, session.collegeId);
      const rosters = await Promise.all(needing.map(async (p) => {
        const a = assignMap.get(p.assignmentId);
        if (!a) return null;
        const sec = a.sectionId ? sections.get(a.sectionId) : null;
        const counsellor = a.counselling === true && a.counsellorUid ? { counsellorUid: a.counsellorUid } : {};
        const where = sec
          ? { department: sec.department, sectionName: sec.name, year: sec.year, courseId: sec.courseId, labBatch: p.labBatch ?? undefined, ...counsellor }
          : a.section?.trim() ? { department: a.department, sectionName: a.section.trim(), year: undefined, courseId: undefined, labBatch: p.labBatch ?? undefined } : null;
        if (!where) return null;
        const enrolled = await enrolledStudentIds(db, session.collegeId, {
          subjectId: a.subjectId, academicYear: collegeYear, semester: a.sectionId ? a.timetableSemester : a.semester,
        });
        const students = onlyEnrolled(sortStudentsForList(await fetchSectionStudentsCached(collegeRef, where)), enrolled).filter((st) => joinedBy(st, date));
        const entries: StudentAttendanceEntry[] = applyOnDutyToEntries(
          students.map((st) => ({ studentId: st.id, rollNumber: st.rollNumber, name: st.name, status: null, ...(st.status === "DETAINED" ? { detained: true as const } : {}) })), onDutyDay, p.periodNumber,
        );
        return { key: `${p.assignmentId}_${p.periodNumber}`, entries: entries.map((e) => ({ studentId: e.studentId, rollNumber: e.rollNumber, name: e.name, status: e.status === "ON_DUTY" ? "ON_DUTY" as const : null, ...(e.locked ? { locked: e.locked, lockedStatus: e.status === "PRESENT" ? "PRESENT" as const : "ABSENT" as const, ...(e.lockLabel ? { lockLabel: e.lockLabel } : {}) } : {}), ...(e.detained ? { detained: true as const } : {}) })) };
      }));
      const rosterBy = new Map(rosters.filter((r): r is NonNullable<typeof r> => !!r).map((r) => [r.key, r.entries]));
      const withRosters = periods.map((p) => ({ ...p, roster: rosterBy.get(`${p.assignmentId}_${p.periodNumber}`) ?? null }));
      // Students with an approved gate pass leave at this time: the period they leave during shows it (display only).
      const gateLeaves: Record<string, string> = {};
      for (const entries of rosterBy.values()) for (const e of entries) { const t = onDutyDay?.labels?.[gateLeaveKey(e.studentId)]; if (t) gateLeaves[e.studentId] = t; }
      return NextResponse.json({ date, periods: [...withRosters, ...programmeRows].map(holdIfWaiting), electivePeriods, allocations: allocationSummaries(allocations), checkIn, gateLeaves });
    }

    return NextResponse.json({ date, periods: [...periods, ...programmeRows].map(holdIfWaiting), electivePeriods, allocations: allocationSummaries(allocations), checkIn });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/today-periods GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
