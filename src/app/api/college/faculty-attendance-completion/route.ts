export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { Timestamp } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodEditDepartment, editableDepartmentNames, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { resolveMergedCourseIds } from "@/lib/departments/courseGrouping";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { isFacultyAvailable } from "@/types";
import { whereIn } from "@/lib/firestore/inQuery";
import { resolvePeriodCompletionStatus } from "@/lib/attendance/periodAttendanceStatus";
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
  courseId: string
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
    new Set(assignmentsSnap.docs.map((d) => (d.data() as TeachingAssignment).facultyId).filter(Boolean))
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

      if (session.role === "HOD") {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        if (!canHodEditDepartment(scope, faculty.department)) {
          return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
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
        const perDateResults = await Promise.all(dates.map(async (d) => {
          const slotsR = await getFacultyPeriodsForDate(db, session.collegeId, facultyId, d);
          if (slotsR.length === 0) return null;
          const snaps = await Promise.all(slotsR.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${d}_${p.slot.periodNumber}`).get()));
          const slotStatuses: PeriodSlotWithStatus[] = slotsR.map((p, i) => {
            const sess = snaps[i].exists ? (snaps[i].data() as StudentAttendanceSession) : null;
            const status = resolvePeriodCompletionStatus({ dateISO: d, endTime: p.endTime, session: sess });
            return { periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime, assignmentId: p.slot.assignmentId, status };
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

      const slots = await getFacultyPeriodsForDate(db, session.collegeId, facultyId, date);

      // Deterministic session doc ids (`${assignmentId}_${date}_${periodNumber}`)
      // - direct gets, no query, same lookup StudentAttendanceSession itself
      // documents. TimetableSlot has no sectionName of its own - resolved via
      // the same assignmentId from teachingAssignments (which already
      // denormalizes it) so the UI can show "which year/section" per period.
      const [sessions, assignments] = await Promise.all([
        Promise.all(
          slots.map((p) =>
            collegeRef
              .collection("studentAttendance")
              .doc(`${p.slot.assignmentId}_${date}_${p.slot.periodNumber}`)
              .get()
          )
        ),
        Promise.all(slots.map((p) => collegeRef.collection("teachingAssignments").doc(p.slot.assignmentId).get())),
      ]);

      const periods = slots.map((p, i) => {
        const sessionSnap = sessions[i];
        const attendanceSession = sessionSnap.exists ? (sessionSnap.data() as StudentAttendanceSession) : null;
        const status = resolvePeriodCompletionStatus({
          dateISO: date,
          endTime: p.endTime,
          session: attendanceSession,
        });
        const assignmentSnap = assignments[i];
        const sectionName = assignmentSnap.exists
          ? (assignmentSnap.data() as TeachingAssignment).sectionName ?? null
          : null;
        return {
          assignmentId: p.slot.assignmentId,
          periodNumber: p.slot.periodNumber,
          startTime: p.startTime,
          endTime: p.endTime,
          courseId: p.slot.courseId,
          year: p.slot.year,
          sectionName,
          subjectName: p.slot.subjectName,
          status,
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
        };
      });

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
      // A department + course narrows "everyone" to the faculty teaching that course.
      let teachingCourse: Set<string> | null = null;
      if (department && courseId) {
        if (hodScope && !canHodEditDepartment(hodScope, department)) {
          return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
        }
        teachingCourse = new Set(await facultyIdsTeachingCourse(collegeRef, department, courseId));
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
            if (ta.isPast || !ta.facultyId) continue;
            if (teachingCourse && !teachingCourse.has(ta.facultyId)) continue;
            outsideOnly.set(ta.facultyId, (outsideOnly.get(ta.facultyId) ?? new Set()).add(d.id));
          }
        }
      }
      const facultySnap = await collegeRef.collection("facultyMembers").get();
      const people = facultySnap.docs
        .map((d) => ({ ...(d.data() as FacultyMember), id: d.id }))
        .filter((f) => isFacultyAvailable(f.status)
          && ((!hodDepartments || hodDepartments.has(f.department ?? "")) || outsideOnly.has(f.id))
          && (!teachingCourse || teachingCourse.has(f.id)));
      // Own-department faculty: every period they teach (as before). Others: only their periods in the HOD's sections.
      const limitTo = (f: FacultyMember & { id: string }) =>
        hodDepartments && !hodDepartments.has(f.department ?? "") ? outsideOnly.get(f.id) ?? new Set<string>() : null;

      const timingCache = new Map();
      const rows: { facultyId: string; name: string; department: string; totalPeriods: number; onTime: number; late: number; notMarked: number; pending: number }[] = [];
      for (let i = 0; i < people.length; i += 8) {
        const chunk = await Promise.all(people.slice(i, i + 8).map(async (f) => {
          const statuses: PeriodSlotWithStatus[] = [];
          const only = limitTo(f);
          for (const d of dates) {
            const slots = (await getFacultyPeriodsForDate(db, session.collegeId, f.id, d, timingCache))
              .filter((p) => !only || only.has(p.slot.assignmentId));
            const snaps = await Promise.all(slots.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${d}_${p.slot.periodNumber}`).get()));
            slots.forEach((p, k) => {
              const sess = snaps[k].exists ? (snaps[k].data() as StudentAttendanceSession) : null;
              statuses.push({
                periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime, assignmentId: p.slot.assignmentId,
                status: resolvePeriodCompletionStatus({ dateISO: d, endTime: p.endTime, session: sess }),
              });
            });
          }
          const agg = aggregateNotPosted(statuses);
          return { facultyId: f.id, name: facultyDisplayName(f), department: f.department ?? "", totalPeriods: agg.totalPeriods, onTime: agg.onTime, late: agg.late, notMarked: agg.notMarked, pending: agg.pending };
        }));
        rows.push(...chunk);
      }
      rows.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
      return NextResponse.json({ dates, rows: rows.filter((r) => r.totalPeriods > 0 || !hodDepartments || hodDepartments.has(r.department)) });
    }

    // An HOD's Edit Attendance picker needs neither: staff edit only their own department's
    // attendance, so it lists that department tree's available faculty directly.
    if (!department && !courseId && session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const names = facultyManageableDepartmentNames(scope);
      if (names.length === 0) return NextResponse.json({ faculty: [] });
      const snap = await whereIn(collegeRef.collection("facultyMembers"), "department", names).get();
      const faculty = snap.docs
        .map((d) => ({ ...(d.data() as FacultyMember), id: d.id }))
        .filter((f) => isFacultyAvailable(f.status))
        .map((f) => ({ facultyId: f.id, name: facultyDisplayName(f), designation: f.designation }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return NextResponse.json({ faculty });
    }

    if (!department || !courseId) {
      return NextResponse.json({ error: "department and courseId are required" }, { status: 400 });
    }

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodEditDepartment(scope, department)) {
        return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
      }
    }

    const facultyIds = await facultyIdsTeachingCourse(collegeRef, department, courseId);

    if (facultyIds.length === 0) {
      return NextResponse.json({ faculty: [] });
    }

    const facultySnaps = await Promise.all(
      facultyIds.map((id) => collegeRef.collection("facultyMembers").doc(id).get())
    );
    const faculty = facultySnaps
      .filter((s) => s.exists)
      .map((s) => {
        const f = s.data() as FacultyMember;
        return { facultyId: s.id, name: facultyDisplayName(f), designation: f.designation };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({ faculty });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-attendance-completion GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
