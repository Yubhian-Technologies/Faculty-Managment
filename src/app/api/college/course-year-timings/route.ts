export const dynamic = "force-dynamic";

import { afterPeriodsFor, allAfterPeriods, dayPeriodClash, type AfterCollegeSettings } from "@/lib/timetable/afterCollege";
import { breakError, dayShapeChanged } from "@/lib/timetable/timingRules";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { syncGatePasses } from "@/lib/gatePasses/keepCurrent";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { getHodDepartmentScope, canHodEditDepartmentId, canHodViewDepartmentId, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { getFreshmanDepartmentIds, structureFromDepartments } from "@/lib/college/academicStructure";
import { inheritedTimingCourseId } from "@/lib/timetable/sharedYearTiming";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { actorName } from "@/lib/fees/http";
import { canSetSemesterDates, fromStored, outsideSessionError, planSemesterWrite, readSemesterDates, sameSemesterDates, semesterListError, type SemesterDates } from "@/lib/college/semesterDates";
import type { BreakConfig, Course, CourseYearTiming, Department, PeriodTiming } from "@/types";
import { semLabel } from "@/lib/academic/format";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "ACCOUNTS", "PANEL_MEMBER", "COLLEGE_STAFF", "ACADEMICS", "EXAM_CELL");
    const { searchParams } = new URL(request.url);
    const courseIdRaw = searchParams.get("courseId");
    const courseIds = courseIdRaw ? courseIdRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];

    const db = getAdminDb();
    let query = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("courseYearTimings") as FirebaseFirestore.Query;

    if (courseIds.length === 1) {
      query = query.where("courseId", "==", courseIds[0]);
    } else if (courseIds.length > 1) {
      query = query.where("courseId", "in", courseIds.slice(0, 30));
    }

    // Faculty / staff pages ask for these timings (and the courses / departments / timings the inheritance below needs)
    // on every open; they change only when the office edits them, so the people who READ them share one copy per server
    // instance for 60 s. The roles that edit them always read fresh, so a save shows at once.
    const cacheMs = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "ACADEMICS"].includes(session.role) ? 0 : 60_000;
    const readDocs = async (key: string, q: FirebaseFirestore.Query) =>
      (await cachedValue(`course-year-timings/${session.collegeId}/${key}`, cacheMs, async () => (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() })))).map((d) => ({ ...d }));
    let timings = (await readDocs(`main/${courseIds.slice().sort().join(",")}`, query)) as unknown as (CourseYearTiming & { id: string })[];

    // Read access is wider than PATCH's write restriction below: a true
    // sub-department with no Course doc of its own (e.g. "CSE [AI&ML]" under
    // "ARTIFICIAL INTELLIGENCE") inherits its parent's single shared course,
    // so the timings filed under the PARENT's departmentId are genuinely this
    // HOD's own course-year to see, even though editing them stays with
    // whoever heads the parent - see canHodViewDepartmentId's own doc-comment.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const ownedTimings = timings.filter((t) => canHodViewDepartmentId(scope, t.departmentId));
      const deniedTimings = timings.filter((t) => !canHodViewDepartmentId(scope, t.departmentId));

      // A lending HOD deep-linked here via a fulfilled Assignment Request
      // (their own faculty placed to teach a subject on ANOTHER department's
      // section - see AssignmentRequestsPanel's "Place on timetable") has no
      // edit rights over that department, but still needs the college-day
      // timing that governs the grid they were sent to, or the editor can
      // never render for them at all. Narrowed the same way
      // canHodManageAssignment's ownsFaculty fallback is: only a course-year
      // where this HOD's OWN faculty roster already holds a real
      // TeachingAssignment unlocks that row - department membership itself
      // grants nothing here.
      if (deniedTimings.length > 0 && courseIds.length > 0) {
        const rosterDeptNames = facultyManageableDepartmentNames(scope);
        const rosterFacultySnap = rosterDeptNames.length > 0
          ? await db.collection("colleges").doc(session.collegeId).collection("facultyMembers")
              .where("department", "in", rosterDeptNames.slice(0, 30)).get()
          : null;
        const rosterIds = new Set((rosterFacultySnap?.docs ?? []).map((d) => d.id));
        if (rosterIds.size > 0) {
          const taQuery = courseIds.length === 1
            ? db.collection("colleges").doc(session.collegeId).collection("teachingAssignments").where("courseId", "==", courseIds[0])
            : db.collection("colleges").doc(session.collegeId).collection("teachingAssignments").where("courseId", "in", courseIds.slice(0, 30));
          const taSnap = await taQuery.get();
          const accessibleYears = new Set(
            taSnap.docs
              .filter((d) => rosterIds.has((d.data() as { facultyId?: string }).facultyId ?? ""))
              .map((d) => Number((d.data() as { year?: number }).year))
          );
          for (const t of deniedTimings) {
            if (accessibleYears.has(Number(t.year))) ownedTimings.push(t);
          }
        }

        // Filtered in memory to avoid a composite index on (courseId IN, status == ALLOCATED).
        const alreadyOwned = new Set(ownedTimings.map((t) => t.id));
        const lendNames = new Set(rosterDeptNames);
        const courseIdSet = new Set(courseIds);
        const lentSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("facultyAssignmentRequests")
          .where("status", "==", "ALLOCATED").get();
        const isLender = lentSnap.docs.some((d) => {
          const data = d.data() as { courseId?: string; targetDepartmentName?: string };
          return data.courseId && courseIdSet.has(data.courseId) && lendNames.has(data.targetDepartmentName ?? "");
        });
        if (isLender) {
          for (const t of deniedTimings) if (!alreadyOwned.has(t.id)) ownedTimings.push(t);
        }
      }

      timings = ownedTimings;
    }

    // A shared first year is configured once, on the common department that
    // runs it (e.g. Basic Science), but a section routed to a managed branch
    // asks by the BRANCH's course id - which has no row of its own for that
    // year. Add the owning course's row for any such year so the timetable
    // editor sees the timings that actually govern it. Only years a manager
    // genuinely owns are filled in (see inheritedTimingCourseId), so a
    // department merely missing its own year stays unconfigured, as before.
    if (courseIds.length > 0) {
      const collegeRef = db.collection("colleges").doc(session.collegeId);
      const [courseDocs, deptDocs, allTimingDocs] = await Promise.all([
        readDocs("courses", collegeRef.collection("courses")),
        readDocs("departments", collegeRef.collection("departments")),
        readDocs("all-timings", collegeRef.collection("courseYearTimings")),
      ]);
      const courses = courseDocs as unknown as Course[];
      const departments = deptDocs as unknown as (Department & { id: string })[];
      const allTimings = allTimingDocs as unknown as (CourseYearTiming & { id: string })[];
      const structure = structureFromDepartments(departments);
      const commonIds = getFreshmanDepartmentIds(departments);
      const sharedDeptIds = new Set(
        departments.filter((d) => commonIds.has(d.id) || (d.parentDepartmentId && commonIds.has(d.parentDepartmentId))).map((d) => d.id)
      );
      const courseById = new Map(courses.map((c) => [c.id, c]));

      for (const targetCourseId of courseIds) {
        const ownCourse = courses.find((c) => c.id === targetCourseId);
        if (!ownCourse) continue;
        const haveYears = new Set(timings.filter((t) => t.courseId === targetCourseId).map((t) => Number(t.year)));
        const span = Number(ownCourse.durationYears) || 0;
        for (let year = 1; year <= span; year++) {
          if (haveYears.has(year)) continue;
          const inheritedId = inheritedTimingCourseId(ownCourse, year, departments, courses);
          if (!inheritedId) continue;
          const inherited = allTimings.find((t) => t.courseId === inheritedId && Number(t.year) === year);
          if (inherited) {
            timings.push({ ...inherited, courseId: targetCourseId, inheritedFromCourseId: inheritedId } as typeof inherited);
            haveYears.add(year);
          }
        }

        if (structure.isCommonFirstYear) {
          for (const year of structure.commonYears) {
            if (year < 1 || year > span || haveYears.has(year)) continue;
            const candidates = allTimings.filter((t) => Number(t.year) === year && sharedDeptIds.has(t.departmentId));
            if (candidates.length === 0) continue;
            const shared =
              candidates.find((t) => ownCourse.catalogId && courseById.get(t.courseId)?.catalogId === ownCourse.catalogId) ??
              candidates[0];
            timings.push({ ...shared, courseId: targetCourseId, inheritedFromCourseId: shared.courseId } as typeof shared);
            haveYears.add(year);
          }
        }
      }
    }

    return NextResponse.json({ timings });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/course-year-timings GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Upsert - one doc per (courseId, year)
export async function POST(request: Request) {
  try {
    // COLLEGE_OFFICE sets these day-shape bounds too (see college-office/
    // timings/page.tsx) - the finer-grained HOD period-by-period breakdown
    // below (PATCH) stays HOD/Principal-only, a separate privilege.
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as {
      departmentId: string;
      courseId: string;
      year: number;
      collegeStartTime: string;
      collegeEndTime: string;
      numberOfPeriods: number;
      periodDurationMinutes: number;
      lunchBreak: BreakConfig;
      shortBreaks: BreakConfig[];
      // As many entries as this course-year actually runs (Office/Principal
      // decides the count, not fixed at 2) - "YYYY-MM-DD" strings, converted
      // to Dates below before storage.
      semesters?: { semester?: number; startDate?: string; classWorkStart?: string; classWorkEnd?: string; classWorkExtendedTo?: string; endDate?: string }[];
    };

    const {
      departmentId, courseId, year, collegeStartTime, collegeEndTime,
      numberOfPeriods, periodDurationMinutes, lunchBreak, shortBreaks,
    } = body;

    if (!departmentId || !courseId || !year || !collegeStartTime || !collegeEndTime || !numberOfPeriods || !periodDurationMinutes) {
      return NextResponse.json({ error: "Missing required timing fields" }, { status: 400 });
    }
    if (!TIME_RE.test(collegeStartTime) || !TIME_RE.test(collegeEndTime)) {
      return NextResponse.json({ error: "Enter valid College Start/End times" }, { status: 400 });
    }

    const availableMinutes = toMinutes(collegeEndTime) - toMinutes(collegeStartTime);
    if (availableMinutes <= 0) {
      return NextResponse.json({ error: "College End Time must be after College Start Time" }, { status: 400 });
    }
    // Same total as defaultPeriodTimings below sums while laying periods out
    // end-to-end, checked up front so a day that can never fit isn't stored
    // at all - not even the client's own submit guard can be relied on here,
    // since COLLEGE_OFFICE can also POST this directly.
    const breaksTotal = (lunchBreak?.durationMinutes || 0) + (shortBreaks ?? []).reduce((sum, sb) => sum + (sb.durationMinutes || 0), 0);
    const requiredMinutes = Number(numberOfPeriods) * Number(periodDurationMinutes) + breaksTotal;
    if (requiredMinutes > availableMinutes) {
      const fmt = (mins: number) => `${Math.floor(mins / 60)}h ${mins % 60}m`;
      return NextResponse.json(
        { error: `Periods and breaks need ${fmt(requiredMinutes)}, but only ${fmt(availableMinutes)} is available between ${collegeStartTime} and ${collegeEndTime}` },
        { status: 400 },
      );
    }

    const badBreak = breakError(Number(numberOfPeriods), lunchBreak, shortBreaks);
    if (badBreak) return NextResponse.json({ error: badBreak }, { status: 400 });

    // Semester dates: Semester Start, Class-Work Start / End (blank = the semester's own), Semester End - checked
    // in lib/college/semesterDates.ts. Saved below only by the Principal / College Admin (see the check there).
    const semesterDates: SemesterDates[] = [];
    for (const s of body.semesters ?? []) {
      const read = readSemesterDates(s, Number(year));
      if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
      semesterDates.push(read.dates);
    }
    const listError = semesterListError(semesterDates, Number(year));
    if (listError) return NextResponse.json({ error: listError }, { status: 400 });

    const db = getAdminDb();

    // Semester dates must not run outside the college's current academic session, when the Principal has set
    // that session's own dates (AcademicSession.startDate/endDate - optional; skipped when absent).
    const currentSession = (await db.collection("colleges").doc(session.collegeId)
      .collection("academicSessions").where("isCurrent", "==", true).limit(1).get()).docs[0]?.data() as
      { label?: string; startDate?: string; endDate?: string } | undefined;

    const now = new Date();
    const docId = `${courseId}_year${year}`;
    const ref = db.collection("colleges").doc(session.collegeId).collection("courseYearTimings").doc(docId);
    const existing = await ref.get();
    const existingData = existing.data() as CourseYearTiming | undefined;

    // Only the Principal / College Admin (normalized to PRINCIPAL) set semester dates. The College Office still
    // saves the day's timings here - its unchanged semester dates pass; a change is refused, nothing written.
    const datesChanged = !sameSemesterDates(fromStored(existingData?.semesters), semesterDates);
    if (datesChanged && !canSetSemesterDates(session)) {
      return NextResponse.json({ error: "Semester dates are set by the Principal or the College Admin. Save the timings without changing them." }, { status: 403 });
    }
    if (datesChanged) {
      const outside = outsideSessionError(semesterDates, currentSession, Number(year));
      if (outside) return NextResponse.json({ error: outside }, { status: 400 });
    }
    const semesterWrite = planSemesterWrite(existingData, semesterDates, currentSession?.label);

    const nextNumberOfPeriods = Number(numberOfPeriods);
    const nextPeriodDurationMinutes = Number(periodDurationMinutes);
    const nextLunchBreak = lunchBreak ?? null;
    const nextShortBreaks = shortBreaks ?? [];

    // The HOD's own period-by-period breakdown (`periods`, see PATCH below)
    // stores explicit clock times, independent of this formula - so if it
    // already exists and the Principal then changes the day's shape here
    // (a break moved/grew, period count/length changed, or the day's outer
    // bounds shifted), those stored times silently stop lining up with the
    // new breaks instead of shifting to match. Regenerate from the plain
    // formula whenever a shape-relevant field actually changes, so the grid
    // never shows a period's old clock time next to a break that's since
    // moved - matches defaultPeriodTimings' own note that it's "a reasonable
    // guess", now kept current instead of only seeded once.
    const shapeChanged = !existingData || dayShapeChanged(existingData, {
      collegeStartTime, collegeEndTime,
      numberOfPeriods: nextNumberOfPeriods, periodDurationMinutes: nextPeriodDurationMinutes,
      lunchBreak: nextLunchBreak, shortBreaks: nextShortBreaks,
    });
    const hadPeriods = Boolean(existingData?.periods?.length);
    // The after-college periods of this year of study travel with the course-year, numbered after its own day (lib/timetable/afterCollege.ts).
    const afterSettings = (await db.collection("colleges").doc(session.collegeId).collection("settings").doc("afterCollegePeriods").get())
      .data() as AfterCollegeSettings | undefined;
    const numbersTaken = dayPeriodClash(Number(nextNumberOfPeriods), allAfterPeriods(existingData));
    if (numbersTaken) return NextResponse.json({ error: numbersTaken }, { status: 409 });
    const { afterPeriods, afterPeriodsBySemester } = afterPeriodsFor(afterSettings, Number(year), String(courseId), {
      numberOfPeriods: Number(nextNumberOfPeriods), periods: existingData?.periods,
      afterPeriods: existingData?.afterPeriods, afterPeriodsBySemester: existingData?.afterPeriodsBySemester,
    });

    await ref.set({
      collegeId: session.collegeId,
      departmentId,
      courseId,
      year: Number(year),
      collegeStartTime,
      collegeEndTime,
      numberOfPeriods: nextNumberOfPeriods,
      periodDurationMinutes: nextPeriodDurationMinutes,
      lunchBreak: nextLunchBreak,
      shortBreaks: nextShortBreaks,
      ...(afterPeriods.length || existingData?.afterPeriods?.length ? { afterPeriods } : {}),
      ...(Object.keys(afterPeriodsBySemester).length || existingData?.afterPeriodsBySemester ? { afterPeriodsBySemester } : {}),
      // Always overwritten with the full submitted list (never merged
      // per-entry) so removing a semester in the form actually removes it
      // here too, instead of surviving because only the others were sent.
      // Finished semesters that drop out are kept in pastSemesters.
      semesters: semesterWrite.semesters,
      ...(semesterWrite.pastSemesters ? { pastSemesters: semesterWrite.pastSemesters } : {}),
      updatedAt: now,
      ...(existing.exists ? {} : { createdAt: now }),
      ...(shapeChanged && hadPeriods
        ? {
            periods: defaultPeriodTimings({
              collegeStartTime,
              numberOfPeriods: nextNumberOfPeriods,
              periodDurationMinutes: nextPeriodDurationMinutes,
              lunchBreak: nextLunchBreak,
              shortBreaks: nextShortBreaks,
            }),
          }
        : {}),
    }, { merge: true });

    if (datesChanged) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: "SEMESTER_DATES_SET", performedBy: session.uid, performedByName: await actorName(db, session), targetId: docId,
        details: {
          semesters: semesterDates.map((d) => `Semester ${semLabel(d.semester, Number(year))}: ${d.start} / class work ${d.classWorkStart} to ${d.classWorkEnd} / ${d.end}`),
          ...(semesterWrite.archived.length ? { keptAsHistory: semesterWrite.archived.map((d) => `Semester ${semLabel(d.semester, Number(year))} (${d.start} to ${d.end})`) } : {}),
        },
      });
    }

    await syncGatePasses(db, session.collegeId, (p) => p.year === Number(year)); // today's gate passes take the new times
    return NextResponse.json({ id: docId }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/course-year-timings POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// HOD-only: fills in the period-by-period breakdown (each period's own
// start/end clock time) within a course-year's college day, which the
// Principal already set via POST above (collegeStartTime/collegeEndTime) -
// this never touches those bounds or anything else Principal-owned, only
// `periods` (and numberOfPeriods, kept in lockstep with periods.length so
// isContiguousBlockAvailable/the timetable solver stay correct - see
// lib/timetable/buildGrid.ts). The record must already exist: an HOD breaks
// down a day the Principal has already bounded, they don't invent the bounds.
export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as {
      courseId?: string;
      year?: number;
      periods?: PeriodTiming[];
    };
    const { courseId, year } = body;
    if (!courseId || !year || !Array.isArray(body.periods)) {
      return NextResponse.json({ error: "courseId, year and periods are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const docId = `${courseId}_year${year}`;
    const ref = db.collection("colleges").doc(session.collegeId).collection("courseYearTimings").doc(docId);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json(
        { error: "Ask the Principal to set up this course-year's college day timings first" },
        { status: 404 },
      );
    }
    const existing = snap.data() as CourseYearTiming;

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodEditDepartmentId(scope, existing.departmentId)) {
        return NextResponse.json({ error: "This course-year isn't in your department" }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, courseId, year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    const periods = [...body.periods].sort((a, b) => a.period - b.period);
    if (periods.length === 0) {
      return NextResponse.json({ error: "Add at least one period" }, { status: 400 });
    }
    for (let i = 0; i < periods.length; i++) {
      const p = periods[i];
      if (p.period !== i + 1) {
        return NextResponse.json({ error: "Periods must be numbered 1, 2, 3, … with no gaps" }, { status: 400 });
      }
      if (!TIME_RE.test(p.startTime) || !TIME_RE.test(p.endTime)) {
        return NextResponse.json({ error: `Period ${p.period}: enter valid start/end times` }, { status: 400 });
      }
      if (p.endTime <= p.startTime) {
        return NextResponse.json({ error: `Period ${p.period}: end time must be after start time` }, { status: 400 });
      }
      if (p.startTime < existing.collegeStartTime || p.endTime > existing.collegeEndTime) {
        return NextResponse.json(
          { error: `Period ${p.period} falls outside the college day (${existing.collegeStartTime}–${existing.collegeEndTime})` },
          { status: 400 },
        );
      }
      if (i > 0 && p.startTime < periods[i - 1].endTime) {
        return NextResponse.json({ error: `Period ${p.period} overlaps period ${periods[i - 1].period}` }, { status: 400 });
      }
    }

    // Consecutive periods aren't required to be back-to-back (checked above,
    // that's just "no overlap") - but wherever the Principal placed a break,
    // this breakdown must actually leave room for it, otherwise the grid ends
    // up interleaving a "Lunch Break" row between two periods with no gap
    // between their clock times at all.
    const breaks = [
      ...(existing.lunchBreak ? [existing.lunchBreak] : []),
      ...(existing.shortBreaks ?? []),
    ];
    for (const brk of breaks) {
      const before = periods.find((p) => p.period === brk.afterPeriod);
      const after = periods.find((p) => p.period === brk.afterPeriod + 1);
      if (!before || !after) continue;
      if (toMinutes(after.startTime) < toMinutes(before.endTime) + brk.durationMinutes) {
        return NextResponse.json(
          { error: `Period ${after.period} must start at least ${brk.durationMinutes} min after period ${before.period} ends, to leave room for the break` },
          { status: 400 },
        );
      }
    }

    const numbersTaken = dayPeriodClash(Math.max(periods.length, ...periods.map((x) => x.period)), allAfterPeriods(existing));
    if (numbersTaken) return NextResponse.json({ error: numbersTaken }, { status: 409 });

    await ref.update({
      periods,
      numberOfPeriods: periods.length,
      updatedAt: new Date(),
    });

    await syncGatePasses(db, session.collegeId, (p) => p.year === Number(year)); // today's gate passes take the new times
    return NextResponse.json({ id: docId });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/course-year-timings PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
