import { compareRollNumbers } from "@/lib/students/listOrder";
export const dynamic = "force-dynamic";

import { loadEffectiveTiming } from "@/lib/college/semester";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { DAY_BY_JS_DAY } from "@/lib/timetable/currentPeriod";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { isAttendedMark, isPermissionEntry } from "@/lib/studentAttendance/counting";
import type { Section, StudentAttendanceMark, StudentAttendanceSession, TimetableSlot } from "@/types";

function toDateStr(v: unknown): string {
  const d = (v as { toDate?: () => Date })?.toDate ? (v as { toDate: () => Date }).toDate() : new Date(v as string);
  return d.toISOString().slice(0, 10);
}

// Drill-down reader over the "Record of the Class Work" already saved on
// each SUBMITTED student-attendance session (see student-attendance/route.ts) -
// deliberately not a separate class-work collection, per CLAUDE.md's Faculty
// Dashboard <-> HOD Timetable connect pattern of reusing existing data.
// DRAFT sessions are excluded: classNotes on those may be empty/unfinished
// (submission is what enforces it being filled in - see
// student-attendance/[id]/route.ts PATCH).
//
// Faculty (PANEL_MEMBER) always see their own records - any `facultyId` they
// pass is ignored. HOD must pass `facultyId` (the target's login uid, same
// value student-attendance sessions key `facultyId` off) and may only look at
// faculty in their own department (not sub-departments/managed branches -
// deliberately narrower than canHodEditDepartment, matching GET
// /api/college/faculty?scope=own, the same "own department" faculty list this
// feature's Faculty-tile step reuses).
//
// Drill levels, selected by which query params are present:
//   (none)                                -> { years:  number[] }
//   ?year=YYYY                            -> { months: number[] }
//   ?year=Y&month=M                       -> { records: DailyRecord[] }        (HOD Monthly Records - unchanged)
//   ?year=Y&month=M&sectionId=S           -> { days: number[] }                (Faculty Attendance Report calendar)
//   ?year=Y&month=M&sectionId=S&date=YYYY-MM-DD -> { classWork, periods, students } (Faculty Attendance Report day view)
//   ?sectionId=S&summary=true&year=Y&month=M    -> { subjects, students }      (Period/Till Now's own Monthly-range shape)
//   ?sectionId=S&summary=true&from=&to=         -> { subjects, students }      ("Period")
//   ?sectionId=S&summary=true&allTime=true      -> { subjects, students }      ("Till now")
// `sectionId` (a real Section doc id) also scopes the years/months levels to
// just that section - see /api/college/class-work-records/sections for the
// Faculty's own section tiles this is driven from.
//
// `summary=true` is a separate, self-contained mode (checked before the
// year/month/date drill chain, never combined with it beyond reusing `year`/
// `month` for its own "whole month" range) - every student in the section x
// this faculty's OWN subject(s) there (usually exactly one, but a faculty
// teaching e.g. both a subject and its lab to the same section gets one
// table per assignmentId), Held/Attend/% across the requested range. No
// weekly breakdown, no calendar/day-view - that's what the unchanged Monthly
// drill above still offers, class notes included.

interface DailyRecord {
  section: string;
  date: string;
  periodNumber: number | null;
  classNotes: string;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const { searchParams } = new URL(request.url);
    const requestedFacultyId = searchParams.get("facultyId");
    const yearParam = searchParams.get("year");
    const monthParam = searchParams.get("month");
    const sectionIdParam = searchParams.get("sectionId");
    const dateParam = searchParams.get("date");
    const summaryParam = searchParams.get("summary") === "true";
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    const allTimeParam = searchParams.get("allTime") === "true";
    const semesterParam = searchParams.get("semester");
    // Metadata-only call - just this section's configured semester numbers,
    // for the Faculty Attendance Report's Semester tab. Skipped ahead of the
    // full attendance scan below.
    const optionsOnlyParam = searchParams.get("optionsOnly") === "true";
    if ((summaryParam || optionsOnlyParam) && !sectionIdParam) {
      return NextResponse.json({ error: "Select a section." }, { status: 400 });
    }
    if (fromParam && toParam && fromParam > toParam) {
      return NextResponse.json({ error: "The From date must be before the To date." }, { status: 400 });
    }
    // From/to without a valid bound must never reach an unbounded
    // Firebase `.where("date", ...).get()` scan - be explicit and fail
    // closed instead.
    if (fromParam && !/^\d{4}-\d{2}-\d{2}$/.test(fromParam)) {
      return NextResponse.json({ error: "from must be a valid date (YYYY-MM-DD)" }, { status: 400 });
    }
    if (toParam && !/^\d{4}-\d{2}-\d{2}$/.test(toParam)) {
      return NextResponse.json({ error: "to must be a valid date (YYYY-MM-DD)" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // This section's configured semester numbers (from its course-year's
    // CourseYearTiming), plus - when a specific one was requested - the date
    // range to filter attendance sessions by. A course-year with no
    // semesters configured has none to offer; the Semester tab stays hidden
    // client-side in that case. Resolved up front since both the metadata-only
    // call and `summary` mode below need it.
    let semesterOptions: number[] = [];
    let semesterFrom: string | null = null;
    let semesterTo: string | null = null;
    let summarySection: Section | null = null;
    if (summaryParam || optionsOnlyParam) {
      const sectionSnap = await collegeRef.collection("sections").doc(sectionIdParam!).get();
      if (!sectionSnap.exists) {
        return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      }
      const section = sectionSnap.data() as Section;
      summarySection = section;
      if (section.courseId) {
        const timing = await loadEffectiveTiming(db, session.collegeId, section.courseId, section.year);
        semesterOptions = (timing?.semesters ?? []).map((s) => s.semester).sort((a, b) => a - b);
        if (semesterParam) {
          const match = timing?.semesters?.find((s) => s.semester === Number(semesterParam));
          if (!match) {
            return NextResponse.json({ error: "That semester isn't configured for this section's course-year" }, { status: 400 });
          }
          semesterFrom = toDateStr(match.startDate);
          semesterTo = toDateStr(match.endDate);
        }
      }
      if (optionsOnlyParam) {
        return NextResponse.json({ availableSemesters: semesterOptions });
      }
    }

    let facultyId: string;
    // An HOD looking at another faculty member's report names them; with no one named (or themselves) it is the HOD's
    // own report - "My Work" > Attendance Register, the same as any faculty member.
    if (session.role === "HOD" && requestedFacultyId && requestedFacultyId !== session.uid) {
      const facSnap = await collegeRef.collection("facultyMembers")
        .where("userUid", "==", requestedFacultyId).limit(1).get();
      if (facSnap.empty) {
        return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      }
      const facultyDept = (facSnap.docs[0].data() as { department?: string }).department ?? "";
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      // canHodManageFacultyDepartment covers every department this HOD owns
      // (ownDepartmentNames - an HOD can head more than one at once - plus
      // true sub-departments), not just the first (scope.departmentName).
      if (!canHodManageFacultyDepartment(scope, facultyDept)) {
        return NextResponse.json({ error: "That faculty is not in your department" }, { status: 403 });
      }
      facultyId = requestedFacultyId;
    } else {
      facultyId = session.uid;
    }

    // Bounds (if any) are applied at query time with .where();
    // unbounded paths keep the same shape so the response contract is
    // stable and callers don't need to special-case "no filter".
    const recordsSnap = await collegeRef.collection("studentAttendance")
      .where("facultyId", "==", facultyId)
      .where("status", "==", "SUBMITTED")
      .get();
    const all = recordsSnap.docs.map((d) => d.data() as StudentAttendanceSession);
    const filtered = sectionIdParam ? all.filter((r) => r.sectionId === sectionIdParam) : all;

    if (summaryParam) {
      const monthStr = monthParam ? String(Number(monthParam)).padStart(2, "0") : null;
      const inRange = filtered.filter((r) => {
        if (semesterFrom && semesterTo) return r.date >= semesterFrom && r.date <= semesterTo;
        if (yearParam && monthStr) return r.date.slice(0, 4) === yearParam && r.date.slice(5, 7) === monthStr;
        if (fromParam && toParam) return r.date >= fromParam && r.date <= toParam;
        return allTimeParam;
      });

      // One column-group per subject this faculty actually taught this
      // section in range (usually exactly one - a faculty teaching both a
      // subject and its lab to the same section gets one per assignmentId,
      // same convention the day-view above uses).
      const subjectsMap = new Map<string, { subjectId: string; subjectName: string }>();
      for (const r of inRange) {
        if (!subjectsMap.has(r.assignmentId)) subjectsMap.set(r.assignmentId, { subjectId: r.subjectId, subjectName: r.subjectName });
      }
      const subjects = Array.from(subjectsMap.entries()).map(([assignmentId, v]) => ({ assignmentId, ...v }));

      const sessionsByAssignment = new Map<string, StudentAttendanceSession[]>();
      for (const r of inRange) {
        const arr = sessionsByAssignment.get(r.assignmentId) ?? [];
        arr.push(r);
        sessionsByAssignment.set(r.assignmentId, arr);
      }

      const section = summarySection!;
      const roster = await fetchSectionStudents(collegeRef, {
        department: section.department,
        sectionName: section.name,
        year: section.year,
        courseId: section.courseId,
      });

      // A student a period's list does not carry (an ELECTIVE the student did not opt for, a lab batch they are not in)
      // is not part of that class at all: it must not count as "held, 0 attended". Anyone who appears in none of the
      // range's lists is left out of the report; with no class posted in range the full roster stays, as before.
      const listed = new Set<string>();
      for (const r of inRange) for (const e of r.entries) listed.add(e.studentId);
      const reportRoster = inRange.length > 0 ? roster.filter((stu) => listed.has(stu.id)) : roster;

      const students = reportRoster
        .map((stu) => {
          const bySubject: Record<string, { held: number; attend: number; permission: number; percent: number | null }> = {};
          for (const sub of subjects) {
            let held = 0;
            let attend = 0;
            let permission = 0;
            for (const r of sessionsByAssignment.get(sub.assignmentId) ?? []) {
              const entry = r.entries.find((e) => e.studentId === stu.id);
              if (!entry) continue; // not on this class's list
              const mark = entry.status;
              held += 1;
              if (isAttendedMark(mark)) attend += 1; // approved duty counts as attended (counting.ts)
              if (isPermissionEntry(entry)) permission += 1;
            }
            bySubject[sub.assignmentId] = { held, attend, permission, percent: held > 0 ? Math.round((attend / held) * 10000) / 100 : null };
          }
          return { id: stu.id, rollNumber: stu.rollNumber, name: stu.name, bySubject };
        })
        .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

      return NextResponse.json({ subjects, students, availableSemesters: semesterOptions });
    }

    if (!yearParam) {
      const years = Array.from(new Set(filtered.map((r) => Number(r.date.slice(0, 4))))).sort((a, b) => b - a);
      return NextResponse.json({ years });
    }

    const year = Number(yearParam);
    const inYear = filtered.filter((r) => Number(r.date.slice(0, 4)) === year);

    if (!monthParam) {
      const months = Array.from(new Set(inYear.map((r) => Number(r.date.slice(5, 7))))).sort((a, b) => a - b);
      return NextResponse.json({ months });
    }

    const monthStr = String(Number(monthParam)).padStart(2, "0");
    const inMonth = inYear.filter((r) => r.date.slice(5, 7) === monthStr);

    // Attendance Report calendar step: which days of this month have a
    // record for this section, before committing to one specific date.
    if (sectionIdParam && !dateParam) {
      const days = Array.from(new Set(inMonth.map((r) => Number(r.date.slice(8, 10))))).sort((a, b) => a - b);
      return NextResponse.json({ days });
    }

    // Everything below needs each record's real period number - the stored
    // field, falling back to the PUBLISHED timetable (this faculty's own
    // assignment, on the record date's weekday) for sessions saved before
    // StudentAttendanceSession.periodNumber existed.
    const needsPeriodLookup = inMonth.some((r) => r.periodNumber == null);
    const periodByAssignmentDay = new Map<string, number>();
    if (needsPeriodLookup) {
      const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, facultyId);
      const slotsSnap = await collegeRef.collection("timetableSlots")
        .where("facultyId", "==", facultyMemberId).get();
      for (const d of slotsSnap.docs) {
        const s = d.data() as TimetableSlot;
        const key = `${s.assignmentId}:${s.day}`;
        const existing = periodByAssignmentDay.get(key);
        if (existing == null || s.periodNumber < existing) {
          periodByAssignmentDay.set(key, s.periodNumber);
        }
      }
    }
    function resolvePeriodNumber(r: StudentAttendanceSession): number | null {
      if (r.periodNumber != null) return r.periodNumber;
      const [y, m, d] = r.date.split("-").map(Number);
      const day = DAY_BY_JS_DAY[new Date(y, m - 1, d).getDay()];
      if (!day) return null;
      return periodByAssignmentDay.get(`${r.assignmentId}:${day}`) ?? null;
    }

    // Attendance Report day view: Class Work + a Regd No/Name x Period pivot,
    // covering only the period(s) this faculty actually taught this section
    // on this exact date (distinct assignments that day - e.g. two different
    // subjects - surface as separate period columns; a lab block spanning
    // several periods still collapses to the one period its session was
    // created under).
    if (sectionIdParam && dateParam) {
      const dayRecords = inMonth.filter((r) => r.date === dateParam);

      const byPeriod = new Map<number, StudentAttendanceSession>();
      for (const r of dayRecords) {
        const p = resolvePeriodNumber(r);
        if (p != null && !byPeriod.has(p)) byPeriod.set(p, r);
      }
      const periods = Array.from(byPeriod.keys()).sort((a, b) => a - b);

      const classWork = periods.map((p) => {
        const r = byPeriod.get(p)!;
        return { periodNumber: p, subjectName: r.subjectName, classNotes: r.classNotes ?? "" };
      });

      const studentMap = new Map<string, {
        studentId: string;
        rollNumber: string;
        name: string;
        statusByPeriod: Record<number, StudentAttendanceMark | null>;
      }>();
      for (const p of periods) {
        const r = byPeriod.get(p)!;
        for (const e of r.entries) {
          let row = studentMap.get(e.studentId);
          if (!row) {
            row = { studentId: e.studentId, rollNumber: e.rollNumber, name: e.name, statusByPeriod: {} };
            studentMap.set(e.studentId, row);
          }
          row.statusByPeriod[p] = e.status;
        }
      }
      const students = [...studentMap.values()]
        .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

      // Subject-wise attendance percentage - one group per distinct
      // assignmentId among today's periods (== one per subject, since a
      // section+subject+faculty combo is exactly one assignmentId). Computed
      // from this faculty's FULL submission history for that assignment
      // (`all`, loaded above before any year/month/date filtering was
      // applied), not just this date/month - "classes conducted" for a
      // subject is every SUBMITTED session doc for its assignmentId (doc id
      // `${assignmentId}_${date}_${periodNumber}`, one per class PERIOD -
      // two consecutive periods of the same assignment on one day are two
      // separate classes, each independently attended/absent), matching what
      // the Faculty actually taught, never a hard-coded period count.
      const assignmentIds = Array.from(new Set(periods.map((p) => byPeriod.get(p)!.assignmentId)));
      const subjects = assignmentIds.map((assignmentId) => {
        const sessionsForAssignment = all.filter(
          (r) => r.assignmentId === assignmentId && r.sectionId === sectionIdParam
        );
        const samplePeriod = periods.find((p) => byPeriod.get(p)!.assignmentId === assignmentId)!;
        const sample = byPeriod.get(samplePeriod)!;
        const subjectPeriods = periods.filter((p) => byPeriod.get(p)!.assignmentId === assignmentId);

        const totalClasses = sessionsForAssignment.length;
        const totalPresentMarks = sessionsForAssignment.reduce((sum, s) => sum + s.presentCount, 0);
        const totalPossibleMarks = sessionsForAssignment.reduce((sum, s) => sum + s.totalStudents, 0);
        const overallPercentage = totalPossibleMarks > 0 ? Math.round((totalPresentMarks / totalPossibleMarks) * 100) : 0;

        // Each student out of the classes whose list carries them: a batch lab the student is not in (or an elective
        // they did not take) is not a class they missed. On-duty periods are left out, as in the range summary.
        const percentageByStudent: Record<string, number> = {};
        for (const row of students) {
          let held = 0;
          let attended = 0;
          for (const s of sessionsForAssignment) {
            const entry = s.entries.find((e) => e.studentId === row.studentId);
            if (!entry) continue;
            held += 1;
            if (isAttendedMark(entry.status)) attended += 1;
          }
          percentageByStudent[row.studentId] = held > 0 ? Math.round((attended / held) * 100) : 0;
        }

        return {
          subjectId: sample.subjectId,
          subjectName: sample.subjectName,
          periods: subjectPeriods,
          totalClasses,
          overallPercentage,
          percentageByStudent,
        };
      });

      return NextResponse.json({ classWork, periods, students, subjects });
    }

    // HOD's Monthly Records daily view - unchanged.
    const records: DailyRecord[] = inMonth
      .map((r) => ({
        section: r.sectionName,
        date: r.date,
        periodNumber: resolvePeriodNumber(r),
        classNotes: r.classNotes ?? "",
      }))
      .sort((a, b) => (a.date === b.date ? (a.periodNumber ?? 0) - (b.periodNumber ?? 0) : a.date.localeCompare(b.date)));

    return NextResponse.json({ records });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/class-work-records GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
