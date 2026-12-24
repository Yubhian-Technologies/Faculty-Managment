export const dynamic = "force-dynamic";

import { withoutCrtReplaced } from "@/lib/timetable/overlay";
import { withCurriculumSerial } from "@/lib/subjects/curriculumOrder";
import { NextResponse } from "next/server";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { getActiveSubstitutionsForDates, currentWeekDateKeys, prewarmSubstitutions } from "@/lib/leave/periodCoverage";
import { loadSectionCore } from "@/lib/students/sectionCore";
import { getSectionTimetableExtras } from "@/lib/students/sectionTimetableExtras";
import { studentSlotFilter } from "@/lib/openElectives/slotQueries";
import { afterCollegePeriodOf, displayPeriodNumber, isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import { loadAfterCollegePeriods } from "@/lib/timetable/afterCollegePeriodsServer";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { resolveCurrentSemester, matchesCurrentSemester, writableSemester } from "@/lib/college/semester";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import type {
  Course,
  CourseYearTiming,
  Department,
  Section,
  StudentRecord,
  Subject,
  TimetableSlot,
  TeachingAssignment,
  TimetableRules,
} from "@/types";

// Student's own weekly timetable - same shape/logic as
// api/college/class-leader/timetable/route.ts, except the section is
// resolved from the student's OWN roster record (findCurrentSectionDoc)
// instead of a login-bound sectionId, since a student login is tied to one
// specific StudentRecord, not a rotating class-rep seat. Never a client-
// supplied sectionId - strictly the caller's own current section.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const { searchParams } = new URL(request.url);

    const weekParam = searchParams.get("week");
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null && semesterParam !== "" ? Number(semesterParam) : null;

    const emptyResponse = {
      course: null,
      section: null,
      timing: null,
      slots: [],
      assignments: [],
      subjects: [],
      resolvedSemester: null,
      availableSemesters: [],
      workingDays: DEFAULT_TIMETABLE_RULES.workingDays,
      departments: [],
    };

    const studentSnap = await collegeRef.collection("students").where("uid", "==", session.uid).limit(1).get();
    if (studentSnap.empty) {
      return NextResponse.json(emptyResponse);
    }
    const studentDoc = studentSnap.docs[0];
    const student = { ...(studentDoc.data() as StudentRecord), id: studentDoc.id };
    if (passwordChangeRequired(student)) return passwordChangeRequiredResponse();

    const sectionDoc = await findCurrentSectionDoc(db, session.collegeId, student);
    if (!sectionDoc) {
      return NextResponse.json(emptyResponse);
    }
    const section = { id: sectionDoc.id, ...sectionDoc.data() } as Section;

    // The substitution pool's lookup starts now, beside the section data's, so a slow cache costs one wait, not two in a row.
    prewarmSubstitutions(db, session.collegeId, currentWeekDateKeys(weekParam ?? undefined));

    // Section-level data (not per student) - shared across the section's students: course, timing, slots and subjects from
    // the fleet-wide copy (sectionCore.ts); assignments, departments and rules from the per-instance copy (sectionTimetableExtras.ts).
    const [core, extras] = await Promise.all([
      loadSectionCore(db, session.collegeId, section),
      getSectionTimetableExtras(db, session.collegeId, section),
    ]);
    const { course, timing, slots: sectionSlots, subjects } = core;
    const { departments, timetableRules, assignments: sectionAssignments } = extras;

    const configuredSemesters = (timing?.semesters ?? []).map((s) => s.semester);
    const validRequestedSemester =
      requestedSemester != null && Number.isFinite(requestedSemester) &&
      (configuredSemesters.length === 0 || configuredSemesters.includes(requestedSemester))
        ? requestedSemester
        : null;
    const currentSemester = validRequestedSemester != null ? validRequestedSemester : resolveCurrentSemester(timing);

    const subjectMap = new Map<string, Subject>(subjects.map((sub) => [sub.id, sub]));

    // The HOD's per-subject cell colour lives on the assignment; shown on screen only.
    const colorByAssignment = new Map(sectionAssignments.map((a) => [a.id, a.cellColor]));
    // An elective period shows only the student's own batch (its slot is per batch, per section).
    const seesSlot = await studentSlotFilter(db, session.collegeId, student.id, currentSemester, core.academicYear);
    const rawSlots = withoutCrtReplaced(sectionSlots)
      .filter((s) => matchesCurrentSemester(s.semester, currentSemester))
      .filter((s) => seesSlot(s as typeof s & { electiveGroupId?: string; electiveBatch?: string }))
      .map((s) => {
        const sub = s.subjectId ? subjectMap.get(s.subjectId) : undefined;
        return { ...s, subjectCode: sub?.code, shortCode: sub?.shortCode, subjectType: sub?.type, cellColor: colorByAssignment.get(s.assignmentId) };
      });

    const assignments = sectionAssignments
      .filter((a) => {
        if (a.isPast) return false;
        const sem = a.timetableSemester ?? a.semester;
        if (sem != null && currentSemester != null) return matchesCurrentSemester(sem, currentSemester);
        return true;
      })
      .map((a) => {
        const sub = a.subjectId ? subjectMap.get(a.subjectId) : undefined;
        return { ...a, shortCode: a.shortCode || sub?.shortCode, subjectType: a.subjectType || sub?.type };
      });

    const substitutions = await getActiveSubstitutionsForDates(
      db,
      session.collegeId,
      currentWeekDateKeys(weekParam ?? undefined),
      // Only the sections whose periods this student sees (their own, plus any elective section) - not every section
      // with a leave in force.
      { sectionIds: Array.from(new Set(rawSlots.map((s) => s.sectionId).filter(Boolean))) }
    );
    const substitutionBySlotId = new Map(substitutions.map((s) => [s.timetableSlotId, s]));
    const slots = rawSlots.map((s) => {
      const sub = substitutionBySlotId.get(s.id);
      return sub
        ? {
            ...s,
            substituteFacultyId: sub.substituteFacultyId,
            substituteFacultyName: sub.substituteFacultyName,
            substituteForName: sub.requesterName,
            substituteDate: sub.date,
          }
        : s;
    });

    // An Honors / Minor period after the college day (this student's own class only - the filter above already dropped
    // everyone else's): shown as the next period, P6 after P5, with its own time. Only this student's copy of the
    // timing and slots is changed; stored data keeps period 101+.
    let shownTiming = timing;
    let shownSlots = slots;
    const afterNumbers = slots.filter((s) => isAfterCollegePeriod(s.periodNumber)).map((s) => s.periodNumber);
    if (timing && afterNumbers.length > 0) {
      const afterList = await loadAfterCollegePeriods(db, session.collegeId, Number(section.year));
      const regular = timing.numberOfPeriods;
      const lastAfter = Math.max(...afterNumbers);
      const extra = afterList
        .filter((a) => a.period <= lastAfter)
        .map((a) => ({ period: displayPeriodNumber(a.period, regular), startTime: a.startTime, endTime: a.endTime }));
      if (extra.length > 0 && afterCollegePeriodOf(afterList, afterNumbers[0])) {
        shownTiming = {
          ...timing,
          numberOfPeriods: regular + extra.length,
          periods: [...(timing.periods?.length ? timing.periods : defaultPeriodTimings(timing)), ...extra],
        };
        shownSlots = slots.map((s) => (isAfterCollegePeriod(s.periodNumber) ? { ...s, periodNumber: displayPeriodNumber(s.periodNumber, regular) } : s));
      }
    }

    return NextResponse.json({
      course,
      section,
      timing: shownTiming,
      slots: shownSlots,
      assignments,
      subjects: await withCurriculumSerial(collegeRef, Array.from(subjectMap.values()) as { id: string }[], section.department),
      resolvedSemester: writableSemester(currentSemester),
      availableSemesters: timing?.semesters ?? [],
      workingDays: timetableRules.workingDays,
      departments,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student/me/timetable GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
