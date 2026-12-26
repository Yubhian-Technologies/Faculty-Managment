export const dynamic = "force-dynamic";

import { isProgramme } from "@/lib/programmes/rules";
import { hodYearViewer } from "@/lib/departments/hodYear";
import { hodClassSectionIds, hodOwnsClass } from "@/lib/studentAttendance/hodClasses";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { NextResponse } from "next/server";
import type { Timestamp } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { getHodDepartmentScope, canHodEditDepartment, canHodManageFacultyDepartment, editableDepartmentNames, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { resolveMergedCourseIds } from "@/lib/departments/courseGrouping";
import { matchingClasses } from "@/lib/studentAttendance/classFilter";
import { classRows, type OwnerCourse, type OwnerDepartment, type OwnerSection } from "@/lib/studentAttendance/classOwners";
import { getSubstitutionEntries } from "@/lib/leave/periodCoverage";
import { matchHeld } from "@/lib/leave/heldBySubstitute";
import { getFacultyPeriodsForDate as allFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { isFacultyAvailable } from "@/types";
import { whereIn } from "@/lib/firestore/inQuery";
import { blockEffectiveEndTimes, resolvePeriodCompletionStatus } from "@/lib/attendance/periodAttendanceStatus";
import { effectiveLabBatch, loadLabBatchModes, type LabBatchModes } from "@/lib/students/labBatchMode";
import { findColleagueMarks, type SharedSessionInfo } from "@/lib/studentAttendance/labClash";
import { aggregateNotPosted, type PeriodSlotWithStatus } from "@/lib/studentAttendance/notPostedAggregation";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { istDateFromParts, istDateKey } from "@/lib/attendance/istTime";
import type { Course, FacultyMember, StudentAttendanceSession, TeachingAssignment } from "@/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Faculty who actually teach `courseId` in `department`, via teachingAssignments.
// The Course dropdown a courseId came from can legally list two different doc
// ids for the same conceptual course (a legacy pre-catalog doc alongside a
// properly catalog-linked one - see lib/departments/courseGrouping.ts) and
// teachingAssignments may be attached to either, so the whole duplicate group is
// resolved here, live, rather than trusting the caller to have deduped.
async function facultyIdsTeachingCourse(
  collegeRef: FirebaseFirestore.DocumentReference,
  department: string,
  courseId: string,
  keep: (ta: TeachingAssignment) => boolean = () => true
): Promise<string[]> {
  let courseIdsToQuery = [courseId];
  const courseSnap = await collegeRef.collection("courses").doc(courseId).get();
  if (courseSnap.exists) {
    const courseDeptId = (courseSnap.data() as Course).departmentId;
    const siblingsSnap = await collegeRef.collection("courses").where("departmentId", "==", courseDeptId).get();
    const siblings = siblingsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Course & { id: string });
    courseIdsToQuery = resolveMergedCourseIds(siblings, courseId);
  }
  const assignmentsSnap = await collegeRef
    .collection("teachingAssignments")
    .where("department", "==", department)
    .where("courseId", "in", courseIdsToQuery)
    .get();
  return Array.from(
    new Set(assignmentsSnap.docs.map((d) => d.data() as TeachingAssignment).filter(keep).map((ta) => ta.facultyId).filter(Boolean))
  );
}


// "HH:MM" in the college's local calendar - sent to the client instead of the
// raw Firestore Timestamp so it doesn't need its own Timestamp deserialization
// (same Asia/Kolkata convention as lib/timetable/currentPeriod.ts's collegeNow).
function formatISTTime(ts: Timestamp | null | undefined): string | null {
  if (!ts) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ts.toDate());
}

type Periods = Awaited<ReturnType<typeof allFacultyPeriodsForDate>>;
// Honors / Minor periods have their own attendance and reports, so they are not part of this one. Nor is a CRT period
// covered as a substitute: its attendance is kept apart (lib/crt), so it would always read "not posted" here.
const getFacultyPeriodsForDate = async (...args: Parameters<typeof allFacultyPeriodsForDate>): Promise<Periods> =>
  (await allFacultyPeriodsForDate(...args)).filter((p) => !isProgramme(p.slot as { programme?: unknown }) && !isOverlaySlot(p.slot));
// A report: each person's slots come from the fleet-shared list (lib/timetable/facultySlots.ts), not a query per day.
const SHARED = { sharedSlots: true } as const;

// Leave substitutes of the report's dates, read once. A failed read reports every period as before.
const substitutionsOn = (db: FirebaseFirestore.Firestore, collegeId: string, dates: string[]) =>
  getSubstitutionEntries(db, collegeId, dates).catch((err) => { console.warn("[faculty-attendance-completion substitutes]", err); return []; });

/** Every section with the departments that run it; an HOD gets only the classes of their own departments. */
async function loadClassRows(collegeRef: FirebaseFirestore.DocumentReference, hodScope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null) {
  const [secSnap, deptSnap, courseSnap] = await Promise.all([
    collegeRef.collection("sections").get(),
    collegeRef.collection("departments").get(),
    collegeRef.collection("courses").get(),
  ]);
  const rows = classRows(
    secSnap.docs.map((d) => ({ ...(d.data() as Omit<OwnerSection, "id">), id: d.id })),
    deptSnap.docs.map((d) => ({ ...(d.data() as Omit<OwnerDepartment, "id">), id: d.id })),
    courseSnap.docs.map((d) => ({ ...(d.data() as Omit<OwnerCourse, "id">), id: d.id })),
  );
  if (!hodScope) return rows;
  const mine = new Set([...hodScope.ownDepartmentNames, ...hodScope.childDepartmentNames]);
  return rows.filter((r) => r.departments?.some((d) => mine.has(d)));
}

function effectiveSlotBatch(p: Periods[number], labModes: LabBatchModes): string | null {
  return effectiveLabBatch(p.slot.labBatch, labModes, p.slot.sectionId, p.slot.subjectId, p.slot.facultyId, p.slot.batchPinned, p.slot) ?? null;
}

function blockEndTimesFor(slots: Periods, labModes: LabBatchModes): string[] {
  return blockEffectiveEndTimes(
    slots.map((p) => ({
      assignmentId: p.slot.assignmentId,
      sectionId: p.slot.sectionId,
      labBatch: effectiveSlotBatch(p, labModes),
      periodNumber: p.slot.periodNumber,
      endTime: p.endTime,
      startTime: p.startTime,
      periodEndTime: p.endTime,
    }))
  );
}

/**
 * One row per period (status, late / offline / admin-updated stamps) - shared by the one-faculty and one-class views.
 * `department` is the class's (the assignment's section department), used to keep an HOD to their own classes.
 */
async function periodRows(
  db: FirebaseFirestore.Firestore, collegeRef: FirebaseFirestore.DocumentReference, date: string, slots: Periods,
  person: { id: string; uid?: string }, substitutions: Awaited<ReturnType<typeof substitutionsOn>>, faculty?: { id: string; name: string },
) {
  const held = matchHeld(substitutions, { facultyId: person.id, uid: person.uid }, date, slots.map((p) => p.slot));
  const [sessions, assignments, labModes] = await Promise.all([
    Promise.all(slots.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${date}_${p.slot.periodNumber}`).get())),
    Promise.all(slots.map((p) => collegeRef.collection("teachingAssignments").doc(p.slot.assignmentId).get())),
    loadLabBatchModes(db, collegeRef.id, slots.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
  ]);
  const effectiveEnds = blockEndTimesFor(slots, labModes);
  // A class several faculty teach together is marked once: the others show who marked it, never "Not Marked".
  const byColleague = await findColleagueMarks(db, collegeRef.id, date, slots, sessions.map((s) => s.get("status") === "SUBMITTED"));
  return slots.map((p, i) => {
    const attendanceSession = sessions[i].exists ? (sessions[i].data() as StudentAttendanceSession) : null;
    const status = resolvePeriodCompletionStatus({ dateISO: date, endTime: effectiveEnds[i] ?? p.endTime, session: attendanceSession });
    const ta = assignments[i].exists ? (assignments[i].data() as TeachingAssignment) : null;
    const electiveGroupId = p.slot.electiveGroupId ?? (ta as { electiveGroupId?: string } | null)?.electiveGroupId ?? null;
    const electiveBatch = p.slot.electiveBatch ?? (ta as { electiveBatch?: string } | null)?.electiveBatch ?? null;
    const labBatch = effectiveSlotBatch(p, labModes);
    // Held by a leave substitute and not posted under this person: the substitute's class, not "Not Marked" here.
    const substitute = attendanceSession?.status === "SUBMITTED" ? undefined : held.get(p.slot.id);
    return {
      assignmentId: p.slot.assignmentId,
      periodNumber: p.slot.periodNumber,
      startTime: p.startTime,
      endTime: p.endTime,
      courseId: p.slot.courseId,
      year: p.slot.year,
      sectionId: p.slot.sectionId ?? ta?.sectionId ?? null,
      sectionName: ta?.sectionName ?? null,
      department: ta?.department ?? "",
      subjectName: p.slot.subjectName,
      ...(labBatch ? { labBatch } : {}),
      ...(electiveGroupId ? { electiveGroupId } : {}),
      ...(electiveBatch ? { electiveBatch } : {}),
      status: byColleague[i] ? ("BY_COLLEAGUE" as const) : substitute !== undefined ? ("WITH_SUBSTITUTE" as const) : status,
      markedByName: byColleague[i] ? byColleague[i]!.facultyName || "another faculty member" : null,
      substituteName: byColleague[i] ? null : substitute ?? null,
      submittedAtDisplay: formatISTTime(attendanceSession?.submittedAt),
      // Marked on the faculty's phone with no internet and sent later: the phone's time at Submit.
      markedOfflineAt: attendanceSession?.markedOffline?.markedAt ?? null,
      // Late Marking: posted after the window closed, with the faculty's reason.
      lateMark: attendanceSession?.lateMark?.submittedAt
        ? { reason: attendanceSession.lateMark.reason, at: attendanceSession.lateMark.submittedAt, notCheckedIn: !!attendanceSession.lateMark.notCheckedIn }
        : null,
      // Corrected by the College Admin / Principal: "Updated by <name> (Admin) on <date>".
      adminUpdated: attendanceSession?.adminUpdated
        ? { byName: attendanceSession.adminUpdated.byName, at: (attendanceSession.adminUpdated.at as { toDate?: () => Date })?.toDate?.()?.toISOString() ?? null }
        : null,
      ...(faculty ? { facultyId: faculty.id, facultyName: faculty.name } : {}),
    };
  });
}

// "Attendance Completion": did a faculty member actually submit student
// attendance for each of their scheduled periods on a given date, and on
// time - distinct from /api/college/attendance/report (staff self check-in)
// and /api/college/section-attendance-report (per-section subject grid).
// Principal/VP see every department; HOD is locked to their own department
// tree (getHodDepartmentScope/canHodEditDepartment, same convention as
// GET /api/college/faculty). College Admin (session role "PRINCIPAL") sees it like the Principal (decided 2026-11-17).
//
// Two modes, selected by which query params are present:
//   date + department + courseId (no facultyId) -> { faculty: [...] }
//     Faculty who actually teach that course (via teachingAssignments), not
//     just anyone in the department - narrows the picker to relevant people.
//   date + facultyId (no courseId)               -> { periods: [...] }
//     That faculty's FULL day for `date`, across every course/section they
//     teach - not just the course used to find them above - since the point
//     is "did they complete all their classes", not one course's worth.
export async function GET(request: Request) {
  try {
    // College Admin (session role PRINCIPAL) sees it like the Principal - its Attendance Reports page offers it.
    // The College Office reads it college-wide too (view only, lib/auth/officeView.ts).
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");

    const { searchParams } = new URL(request.url);
    const date = searchParams.get("date") ?? "";
    const department = searchParams.get("department") ?? "";
    const courseId = searchParams.get("courseId") ?? "";
    const facultyId = searchParams.get("facultyId") ?? "";
    const fromParam = searchParams.get("from")?.trim() || "";
    const toParam = searchParams.get("to")?.trim() || "";
    const allTime = searchParams.get("allTime") === "true" || searchParams.get("tillNow") === "true";
    const yearParam = searchParams.get("year")?.trim() || "";
    const monthParam = searchParams.get("month")?.trim() || "";
    const hasRange = !!(fromParam || toParam || allTime || (yearParam && monthParam));

    // The choices of the Pending Attendance filters (Department / Course / Year / Section).
    if (searchParams.get("classes") === "true") {
      const db = getAdminDb();
      const hodScope = session.role === "HOD" ? await getHodDepartmentScope(db, session.collegeId, session.uid) : null;
      return NextResponse.json({ classes: await loadClassRows(db.collection("colleges").doc(session.collegeId), hodScope) });
    }

    if (!DATE_RE.test(date) && !hasRange) {
      return NextResponse.json({ error: "A valid date (YYYY-MM-DD) or range (from/to or allTime or year+month) is required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    if (facultyId) {
      const facultySnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
      if (!facultySnap.exists) {
        return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      }
      const faculty = facultySnap.data() as FacultyMember;

      // An HOD: their own department's faculty (every period), or - Edit Attendance, one date - someone from another
      // department who teaches one of the HOD's classes (only those classes' periods; `onlyHodClasses`).
      let onlyHodClasses: ((row: { sectionId: string | null; department: string }) => boolean) | null = null;
      if (session.role === "HOD") {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        if (!canHodEditDepartment(scope, faculty.department)) {
          const mine = hasRange ? new Set<string>() : await hodClassSectionIds(db, session.collegeId, session.uid);
          const isMine = (row: { sectionId?: string | null; department?: string | null }) =>
            (!!row.sectionId && mine.has(row.sectionId)) || canHodManageFacultyDepartment(scope, row.department ?? "");
          const teachesHere = !hasRange && (await collegeRef.collection("teachingAssignments").where("facultyId", "==", facultyId).get())
            .docs.some((d) => { const ta = d.data() as TeachingAssignment; return !ta.isPast && isMine(ta); });
          if (!teachesHere) {
            return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
          }
          onlyHodClasses = isMine;
        }
      }

      // Aggregated range mode for not-posted reports (monthly/period/tillNow)
      if (hasRange) {
        const dates: string[] = [];
        if (allTime) {
          // Cap at 365 days back to bound reads. Anchored on the IST calendar
          // day (istDateKey/istDateFromParts - same helpers currentPeriod.ts's
          // collegeNow uses), not a raw `new Date()` local-server day - a
          // UTC-hosted function is 5h30 behind India, so during the first
          // ~5.5h of every IST day, local Date getters would report
          // yesterday's date and silently drop the most recent day from range.
          const todayIST = istDateKey();
          const [ty, tm, td] = todayIST.split("-").map(Number);
          for (let i = 0; i < 365; i++) {
            const anchor = istDateFromParts(ty, tm, td);
            const d = new Date(anchor.getTime() - i * 24 * 60 * 60 * 1000);
            dates.unshift(istDateKey(d));
          }
        } else if (yearParam && monthParam) {
          const y = Number(yearParam), m = Number(monthParam);
          const dim = new Date(y, m, 0).getDate();
          for (let d = 1; d <= dim; d++) dates.push(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
        } else if (fromParam && toParam) {
          if (!DATE_RE.test(fromParam) || !DATE_RE.test(toParam) || fromParam > toParam) {
            return NextResponse.json({ error: "Valid from/to (YYYY-MM-DD) with from <= to required" }, { status: 400 });
          }
          const start = new Date(fromParam + "T00:00:00");
          const end = new Date(toParam + "T00:00:00");
          for (let cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
            dates.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`);
          }
          if (dates.length > 365) return NextResponse.json({ error: "Range too large (max 365 days)" }, { status: 400 });
        } else {
          return NextResponse.json({ error: "Provide from/to, allTime, or year+month for range" }, { status: 400 });
        }
        // Independent per-date lookups - run concurrently instead of one
        // await per date (an allTime request spans up to 365 dates, which
        // serialized into hundreds of round trips otherwise).
        const substitutions = await substitutionsOn(db, session.collegeId, dates);
        const perDateResults = await Promise.all(dates.map(async (d) => {
          const slotsR = await getFacultyPeriodsForDate(db, session.collegeId, facultyId, d, undefined, SHARED);
          if (slotsR.length === 0) return null;
          const [snaps, labModes] = await Promise.all([
            Promise.all(slotsR.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${d}_${p.slot.periodNumber}`).get())),
            loadLabBatchModes(db, session.collegeId, slotsR.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
          ]);
          const effectiveEnds = blockEndTimesFor(slotsR, labModes);
          const held = matchHeld(substitutions, { facultyId, uid: faculty.userUid }, d, slotsR.map((p) => p.slot));
          const byColleague: (SharedSessionInfo | undefined)[] = await findColleagueMarks(db, session.collegeId, d, slotsR, snaps.map((x) => x.get("status") === "SUBMITTED"));
          // Periods a colleague marked for the shared class are not this person's to post: left out of their counts.
          const slotStatuses = slotsR.flatMap((p, i): PeriodSlotWithStatus[] => {
            if (byColleague[i]) return [];
            // Nor are the periods a leave substitute holds (unless posted under this person - attendance only).
            if (held.has(p.slot.id) && snaps[i].get("status") !== "SUBMITTED") return [];
            const sess = snaps[i].exists ? (snaps[i].data() as StudentAttendanceSession) : null;
            const status = resolvePeriodCompletionStatus({ dateISO: d, endTime: effectiveEnds[i] ?? p.endTime, session: sess });
            return [{ periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime, assignmentId: p.slot.assignmentId, status }];
          });
          return { date: d, slotStatuses };
        }));

        const byDate: Record<string, { periods: number; notMarked: number }> = {};
        const allStatuses: PeriodSlotWithStatus[] = [];
        for (const r of perDateResults) {
          if (!r) continue;
          const dayAgg = aggregateNotPosted(r.slotStatuses);
          byDate[r.date] = { periods: dayAgg.totalPeriods, notMarked: dayAgg.notMarked };
          allStatuses.push(...r.slotStatuses);
        }
        const overall = aggregateNotPosted(allStatuses);
        return NextResponse.json({
          facultyId, facultyName: facultyDisplayName(faculty), dates,
          totalPeriods: overall.totalPeriods, onTime: overall.onTime, late: overall.late,
          notMarked: overall.notMarked, pending: overall.pending, notPosted: overall.notPosted,
          byDate,
        });
      }

      const slots = await getFacultyPeriodsForDate(db, session.collegeId, facultyId, date, undefined, SHARED);
      const all = await periodRows(db, collegeRef, date, slots, { id: facultyId, uid: faculty.userUid }, await substitutionsOn(db, session.collegeId, [date]));
      const periods = onlyHodClasses ? all.filter((r) => onlyHodClasses!(r)) : all;

      return NextResponse.json({ facultyId, facultyName: facultyDisplayName(faculty), date, periods });
    }

    // Everyone at once ("All departments" in the picker): per-faculty not-posted
    // counts for a day or a short period. Principal/VP: the whole college; an
    // HOD: their own department tree only (same boundary as the single-faculty
    // path above). Capped at 31 days because every faculty x day is a timetable
    // lookup, and run a handful of faculty at a time rather than all at once.
    if (searchParams.get("all") === "true") {
      const dates: string[] = [];
      if (fromParam && toParam) {
        if (!DATE_RE.test(fromParam) || !DATE_RE.test(toParam) || fromParam > toParam) {
          return NextResponse.json({ error: "Valid from/to (YYYY-MM-DD) with from <= to required" }, { status: 400 });
        }
        for (let cur = new Date(fromParam + "T00:00:00"); cur <= new Date(toParam + "T00:00:00"); cur.setDate(cur.getDate() + 1)) {
          dates.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`);
        }
        if (dates.length > 31) return NextResponse.json({ error: "Pick at most 31 days when viewing all faculty" }, { status: 400 });
      } else if (DATE_RE.test(date)) {
        dates.push(date);
      } else {
        return NextResponse.json({ error: "A valid date or from/to is required" }, { status: 400 });
      }

      const hodScope = session.role === "HOD" ? await getHodDepartmentScope(db, session.collegeId, session.uid) : null;
      const hodDepartments = hodScope ? new Set(facultyManageableDepartmentNames(hodScope)) : null;
      const hodSees = hodScope ? await hodYearViewer(db, session.collegeId, hodScope) : undefined;
      // Department / Course / Year / Section narrow the report to those CLASSES: the faculty teaching them, and only
      // their periods there. Nothing chosen ("All" everywhere) reports every period, as before.
      const filter = {
        department: department || undefined,
        course: searchParams.get("course")?.trim() || undefined,
        year: Number(searchParams.get("studyYear")) || undefined,
        sectionId: searchParams.get("sectionId") || undefined,
      };
      let classes: { sectionIds: Set<string>; assignmentIds: Set<string>; facultyIds: Set<string> } | null = null;
      if (Object.values(filter).some(Boolean)) {
        if (hodScope && department && !canHodEditDepartment(hodScope, department)) {
          return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
        }
        const sectionIds = new Set(matchingClasses(await loadClassRows(collegeRef, hodScope), filter).map((r) => r.id));
        const taDocs = sectionIds.size
          ? (await whereIn(collegeRef.collection("teachingAssignments"), "sectionId", [...sectionIds]).get()).docs
          : [];
        classes = {
          sectionIds,
          assignmentIds: new Set(taDocs.map((d) => d.id)),
          facultyIds: new Set(taDocs.map((d) => (d.data() as TeachingAssignment).facultyId).filter(Boolean)),
        };
      }
      // An HOD's report covers the same people as the HOD dashboard: their departments' faculty, plus anyone from
      // another department who teaches one of their sections (e.g. Basic Science faculty taking 1st-year ECE) -
      // for those, only the periods of the HOD's sections count (`outsideOnly`: their assignment ids there).
      const outsideOnly = new Map<string, Set<string>>();
      if (hodScope) {
        const names = editableDepartmentNames(hodScope);
        if (names.length) {
          const taSnap = await whereIn(collegeRef.collection("teachingAssignments"), "department", names).get();
          for (const d of taSnap.docs) {
            const ta = d.data() as TeachingAssignment;
            if (ta.isPast || !ta.facultyId || (hodSees && !hodSees(ta))) continue;
            if (classes && !classes.facultyIds.has(ta.facultyId)) continue;
            outsideOnly.set(ta.facultyId, (outsideOnly.get(ta.facultyId) ?? new Set()).add(d.id));
          }
        }
      }
      const facultySnap = await collegeRef.collection("facultyMembers").get();
      const people = facultySnap.docs
        .map((d) => ({ ...(d.data() as FacultyMember), id: d.id }))
        .filter((f) => isFacultyAvailable(f.status)
          && ((!hodDepartments || hodDepartments.has(f.department ?? "")) || outsideOnly.has(f.id))
          && (!classes || classes.facultyIds.has(f.id)));
      // Own-department faculty: every period they teach (as before). Others: only their periods in the HOD's sections.
      const limitTo = (f: FacultyMember & { id: string }) =>
        hodDepartments && !hodDepartments.has(f.department ?? "") ? outsideOnly.get(f.id) ?? new Set<string>() : null;

      const substitutions = await substitutionsOn(db, session.collegeId, dates);
      const timingCache = new Map();
      const sharedCache = new Map<string, Promise<SharedSessionInfo[]>>();
      const rows: {
        facultyId: string; name: string; department: string;
        totalPeriods: number; onTime: number; late: number; notMarked: number; pending: number;
        byDate: Record<string, { periods: number; notMarked: number; pending: number }>;
      }[] = [];
      for (let i = 0; i < people.length; i += 8) {
        const chunk = await Promise.all(people.slice(i, i + 8).map(async (f) => {
          const statuses: PeriodSlotWithStatus[] = [];
          const byDate: Record<string, { periods: number; notMarked: number; pending: number }> = {};
          const only = limitTo(f);
          for (const d of dates) {
            const slots = (await getFacultyPeriodsForDate(db, session.collegeId, f.id, d, timingCache, SHARED))
              .filter((p) => !only || only.has(p.slot.assignmentId))
              .filter((p) => !classes || classes.assignmentIds.has(p.slot.assignmentId) || (!!p.slot.sectionId && classes.sectionIds.has(p.slot.sectionId)));
            const [snaps, labModes] = await Promise.all([
              Promise.all(slots.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${d}_${p.slot.periodNumber}`).get())),
              loadLabBatchModes(db, session.collegeId, slots.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
            ]);
            const effectiveEnds = blockEndTimesFor(slots, labModes);
            const held = matchHeld(substitutions, { facultyId: f.id, uid: f.userUid }, d, slots.map((p) => p.slot));
            const byColleague = await findColleagueMarks(db, session.collegeId, d, slots, snaps.map((x) => x.get("status") === "SUBMITTED"), sharedCache);
            const dayStatuses: PeriodSlotWithStatus[] = [];
            slots.forEach((p, k) => {
              if (byColleague[k]) return;
              if (held.has(p.slot.id) && snaps[k].get("status") !== "SUBMITTED") return;
              const sess = snaps[k].exists ? (snaps[k].data() as StudentAttendanceSession) : null;
              const item: PeriodSlotWithStatus = {
                periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime, assignmentId: p.slot.assignmentId,
                status: resolvePeriodCompletionStatus({ dateISO: d, endTime: effectiveEnds[k] ?? p.endTime, session: sess }),
              };
              dayStatuses.push(item);
              statuses.push(item);
            });
            if (dayStatuses.length > 0) {
              const dayAgg = aggregateNotPosted(dayStatuses);
              byDate[d] = { periods: dayAgg.totalPeriods, notMarked: dayAgg.notMarked, pending: dayAgg.pending };
            }
          }
          const agg = aggregateNotPosted(statuses);
          return { facultyId: f.id, name: facultyDisplayName(f), department: f.department ?? "", totalPeriods: agg.totalPeriods, onTime: agg.onTime, late: agg.late, notMarked: agg.notMarked, pending: agg.pending, byDate };
        }));
        rows.push(...chunk);
      }
      rows.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
      // Each department's people in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page).
      const arrangedRows = await arrangeFacultyRows(db, session.collegeId, rows, (r) => ({ department: r.department, facultyId: r.facultyId }));
      return NextResponse.json({ dates, rows: arrangedRows.filter((r) => r.totalPeriods > 0 || (!classes && (!hodDepartments || hodDepartments.has(r.department)))) });
    }

    // An HOD's Edit Attendance: one CLASS's periods that date, whoever taught them (date + sectionId) - the
    // edit itself is judged by the section's department (office-correction), so the teacher's department doesn't matter.
    const sectionIdParam = searchParams.get("sectionId") ?? "";
    if (sectionIdParam && session.role === "HOD" && DATE_RE.test(date)) {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const secSnap = await collegeRef.collection("sections").doc(sectionIdParam).get();
      if (!secSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      if (!(await hodOwnsClass(db, session.collegeId, session.uid, scope, { sectionId: sectionIdParam, department: String(secSnap.get("department") ?? "") }))) {
        return NextResponse.json({ error: "That class is not in your department" }, { status: 403 });
      }
      const taSnap = await collegeRef.collection("teachingAssignments").where("sectionId", "==", sectionIdParam).get();
      const facultyIds = [...new Set(taSnap.docs.map((d) => d.data() as TeachingAssignment).filter((ta) => !ta.isPast && ta.facultyId).map((ta) => ta.facultyId))];
      const people = await Promise.all(facultyIds.map((id) => collegeRef.collection("facultyMembers").doc(id).get()));
      const substitutions = await substitutionsOn(db, session.collegeId, [date]);
      const timingCache = new Map();
      const perFaculty = await Promise.all(people.filter((f) => f.exists).map(async (f) => {
        const slots = (await getFacultyPeriodsForDate(db, session.collegeId, f.id, date, timingCache, SHARED)).filter((p) => p.slot.sectionId === sectionIdParam);
        const member = f.data() as FacultyMember;
        return slots.length ? periodRows(db, collegeRef, date, slots, { id: f.id, uid: member.userUid }, substitutions, { id: f.id, name: facultyDisplayName(member) }) : [];
      }));
      const periods = perFaculty.flat().sort((a, b) => a.periodNumber - b.periodNumber || String(a.facultyName).localeCompare(String(b.facultyName)));
      return NextResponse.json({ sectionId: sectionIdParam, date, periods });
    }

    // An HOD's Edit Attendance picker: their department tree's available faculty, plus anyone from another department
    // who teaches one of their classes (`outside`, only those classes' periods are shown for them), and the HOD's
    // classes for the By Class picker.
    if (!department && !courseId && session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const names = facultyManageableDepartmentNames(scope);
      const classDepts = editableDepartmentNames(scope);
      const [ownSnap, taSnap, scoped] = await Promise.all([
        names.length ? whereIn(collegeRef.collection("facultyMembers"), "department", names).get() : Promise.resolve(null),
        classDepts.length ? whereIn(collegeRef.collection("teachingAssignments"), "department", classDepts).get() : Promise.resolve(null),
        scopedSections(db, session.collegeId, { kind: "hod", uid: session.uid }),
      ]);
      // The HOD's classes: the HOD dashboard's sections (a coordinated branch's shared year only).
      const mine = new Set(scoped.sections.map((x) => x.id));
      const own = (ownSnap?.docs ?? []).map((d) => ({ ...(d.data() as FacultyMember), id: d.id })).filter((f) => isFacultyAvailable(f.status));
      const ownIds = new Set(own.map((f) => f.id));
      const outsideIds = [...new Set((taSnap?.docs ?? []).map((d) => d.data() as TeachingAssignment)
        .filter((ta) => !ta.isPast && ta.facultyId && !ownIds.has(ta.facultyId) && !!ta.sectionId && mine.has(ta.sectionId))
        .map((ta) => ta.facultyId))];
      const outsideDocs = await Promise.all(outsideIds.map((id) => collegeRef.collection("facultyMembers").doc(id).get()));
      const outside = outsideDocs.filter((d) => d.exists).map((d) => ({ ...(d.data() as FacultyMember), id: d.id })).filter((f) => isFacultyAvailable(f.status));
      const row = (f: FacultyMember & { id: string }, isOutside: boolean) => ({ facultyId: f.id, name: facultyDisplayName(f), designation: f.designation, department: f.department ?? "", ...(isOutside ? { outside: true } : {}) });
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      const ownRows = await arrangeFacultyRows(db, session.collegeId, own.map((f) => row(f, false)).sort(byName), (r) => ({ department: r.department, facultyId: r.facultyId }));
      const outsideRows = await arrangeFacultyRows(db, session.collegeId, outside.map((f) => row(f, true)).sort((a, b) => a.department.localeCompare(b.department) || byName(a, b)), (r) => ({ department: r.department, facultyId: r.facultyId }));
      const faculty = [...ownRows, ...outsideRows];
      const sections = scoped.sections
        .slice().sort((a, b) => a.year - b.year || a.department.localeCompare(b.department) || a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map((x) => ({ id: x.id, label: x.label, department: x.department, year: x.year }));
      return NextResponse.json({ faculty, sections });
    }

    if (!department || !courseId) {
      return NextResponse.json({ error: "department and courseId are required" }, { status: 400 });
    }

    let hodSees: ((ta: TeachingAssignment) => boolean) | undefined;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodEditDepartment(scope, department)) {
        return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
      }
      hodSees = await hodYearViewer(db, session.collegeId, scope);
    }

    const facultyIds = await facultyIdsTeachingCourse(collegeRef, department, courseId, hodSees);

    if (facultyIds.length === 0) {
      return NextResponse.json({ faculty: [] });
    }

    const facultySnaps = await Promise.all(
      facultyIds.map((id) => collegeRef.collection("facultyMembers").doc(id).get())
    );
    const faculty = facultySnaps
      .filter((s) => s.exists && isFacultyAvailable((s.data() as FacultyMember).status))
      .map((s) => {
        const f = s.data() as FacultyMember;
        return { facultyId: s.id, name: facultyDisplayName(f), designation: f.designation, department: f.department ?? "" };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    // Each department's people in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page).
    return NextResponse.json({ faculty: await arrangeFacultyRows(db, session.collegeId, faculty, (r) => ({ department: r.department, facultyId: r.facultyId })) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-attendance-completion GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
