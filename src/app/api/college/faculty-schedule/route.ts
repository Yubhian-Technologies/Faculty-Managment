import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
export const dynamic = "force-dynamic";

import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { withoutCrtReplaced } from "@/lib/timetable/overlay";
import { loadCrtReplacers } from "@/lib/timetable/crtReplace";
import { istDateKey } from "@/lib/attendance/istTime";
import { NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveCurrentSemester, matchesCurrentSemester, loadEffectiveTiming } from "@/lib/college/semester";
import { semesterState } from "@/lib/college/semesterPhase";
import { isTimetableInchargeAnywhere } from "@/lib/departments/timetableIncharge";
import { isFacultyAvailable } from "@/types";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { requestAllocations } from "@/lib/teaching/requestAllocations";
import type { CourseYearTiming, FacultyAssignmentRequest, PeriodTiming, Section, TimetableDraft, TimetableSlot } from "@/types";

const LOOKUP_ROLES_OTHER_THAN_STAFF = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER"];

// A deliberately narrow, read-only cross-department lookup: unlike
// /api/college/faculty and /api/college/courses (which reject a department
// outside the caller's own management scope on purpose), an HOD or Timetable
// Incharge legitimately needs to check ANOTHER department's faculty and
// their real schedule before sending/allocating a lend request, or before
// marking a lent faculty's busy periods (see AssignmentRequestsPanel). Only
// ever returns a name and a bare schedule - never contact info, salary,
// designation, or anything else a full faculty-roster read would expose.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { searchParams } = new URL(request.url);
    const departmentId = searchParams.get("departmentId");
    const db = getAdminDb();

    // Supporting staff may use this lookup only while they hold a Timetable
    // Incharge delegation (it exists to check a faculty's week before an
    // Assignment Request / busy-period declaration, which is the Incharge's
    // job). The gate bites only when COLLEGE_STAFF is the caller's sole
    // qualifying role: anyone who also holds HOD, Principal, VP, Super Admin
    // or Faculty keeps exactly the access that role already gave them.
    const heldRoles = session.roles ?? [session.role];
    const onlyStaff = session.role === "COLLEGE_STAFF" && !heldRoles.some((r) => LOOKUP_ROLES_OTHER_THAN_STAFF.includes(r));
    if (onlyStaff && !(await isTimetableInchargeAnywhere(db, session.collegeId, session.uid))) {
      return NextResponse.json({ error: "The Faculty Timetable is available to a Timetable Incharge only" }, { status: 403 });
    }
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    // `me=1`: the caller's own schedule - resolved server-side from the
    // session, so a faculty never has to (or can) pick anyone.
    const facultyId = searchParams.get("me") === "1"
      ? await resolveFacultyMemberId(db, session.collegeId, session.uid)
      : searchParams.get("facultyId");

    if (departmentId) {
      const deptSnap = await collegeRef.collection("departments").doc(departmentId).get();
      if (!deptSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
      const departmentName = (deptSnap.data() as { name?: string }).name ?? "";

      const facultySnap = await collegeRef.collection("facultyMembers")
        .where("department", "==", departmentName).get();
      const faculty = facultySnap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; legalName?: string; status?: string })
        .filter((f) => isFacultyAvailable(f.status))
        .map((f) => ({ id: f.id, name: facultyDisplayName(f) }))
        .sort((a, b) => a.name.localeCompare(b.name));

      // The department's arranged faculty order (Arrange Order on the HOD / Principal Staff Profiles page).
      return NextResponse.json({ faculty: await arrangeFacultyRows(db, session.collegeId, faculty, (f) => ({ department: departmentName, facultyId: f.id })) });
    }

    if (facultyId) {
      const facultySnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
      if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      const facultyName = facultyDisplayName(facultySnap.data() as { legalName?: string });

      const [slotsSnap, draftsSnap, requestsSnap] = await Promise.all([
        collegeRef.collection("timetableSlots").where("facultyId", "==", facultyId).get(),
        // An unpublished draft occupies this faculty just as surely as a live
        // slot does - loadTimetableContext already refuses to double-book
        // against one (see its own doc-comment), so a schedule that ignored
        // drafts showed someone "Free" in a period the app itself would not
        // let you give away. Small collection: one doc per section+semester.
        collegeRef.collection("timetableDrafts").get(),
        // Busy periods another department declared when it borrowed this
        // faculty (see FacultyAssignmentRequest.busyPeriods) - they never
        // become timetable slots, so without this the lookup showed the
        // faculty as free (or as having nothing booked at all) in hours the
        // timetable editor itself refuses to place them in.
        // A request can hold several allocated faculty (allocatedFacultyIds); an older
        // one only has allocatedFacultyId - both are looked up, then merged.
        Promise.all([
          collegeRef.collection("facultyAssignmentRequests").where("allocatedFacultyIds", "array-contains", facultyId).get(),
          collegeRef.collection("facultyAssignmentRequests").where("allocatedFacultyId", "==", facultyId).get(),
        ]).then(([a, b]) => ({ docs: Array.from(new Map([...a.docs, ...b.docs].map((d) => [d.id, d])).values()) })),
      ]);
      const rawSlots = withoutCrtReplaced(slotsSnap.docs.map((d) => d.data() as TimetableSlot), istDateKey(), await loadCrtReplacers(db, session.collegeId));

      // Draft periods for this faculty, reshaped to look like published ones.
      // A draft that has already been published is skipped - its slots are in
      // timetableSlots above, and counting both would show them twice.
      const draftSlots: (TimetableSlot & { isDraft: true })[] = [];
      for (const d of draftsSnap.docs) {
        const draft = { id: d.id, ...d.data() } as TimetableDraft;
        if (draft.status !== "DRAFT") continue;
        for (const ds of draft.slots ?? []) {
          if (ds.facultyId !== facultyId) continue;
          draftSlots.push({
            day: ds.day, periodNumber: ds.periodNumber, subjectName: ds.subjectName,
            courseId: draft.courseId, year: draft.year, sectionId: draft.sectionId,
            semester: draft.semester ?? null, isDraft: true,
          } as unknown as TimetableSlot & { isDraft: true });
        }
      }

      // Declared-busy periods, reshaped like slots in the course-year they were
      // declared against (the lender picks that year explicitly; older entries
      // fall back to the request's own), so the period grid below lays out
      // against the right timings.
      for (const d of requestsSnap.docs) {
        const r = d.data() as FacultyAssignmentRequest;
        if (r.status !== "ALLOCATED") continue;
        // This faculty's own busy periods on the request (not the other faculty's).
        const mine = requestAllocations(r).find((a) => a.facultyId === facultyId);
        for (const bp of mine?.busyPeriods ?? []) {
          draftSlots.push({
            day: bp.day, periodNumber: bp.period, subjectName: r.subjectName,
            courseId: r.courseId, year: bp.year ?? r.year, sectionId: "",
            semester: null, isDraft: false, isDeclared: true, declaredFor: r.requestingDepartment,
          } as unknown as TimetableSlot & { isDraft: true });
        }
      }

      // Only THIS faculty's currently-relevant slots - each checked against
      // its OWN course-year's current semester (a slot from an
      // already-finished semester of its own course-year must never read as
      // "busy" today), same rule loadTimetableContext's busyFaculty already
      // follows. Timings are fetched once per distinct (courseId, year) pair
      // in this small set, not per slot.
      const distinctCourseYears = new Map<string, { courseId: string; year: number }>();
      for (const s of [...rawSlots, ...draftSlots]) distinctCourseYears.set(`${s.courseId}_${s.year}`, { courseId: s.courseId, year: s.year });
      const currentSemesterByCourseYear = new Map<string, number | null>();
      // Kept so the grid can be laid out against a real course-year's own
      // periods without the caller having to pick one - see `periods` below.
      const timingByCourseYear = new Map<string, CourseYearTiming | null>();
      await Promise.all(
        Array.from(distinctCourseYears.entries()).map(async ([key, { courseId, year }]) => {
          // Includes the main department's timing for a sub-department / shared-year section.
          const timing = await loadEffectiveTiming(db, session.collegeId, courseId, year);
          timingByCourseYear.set(key, timing);
          currentSemesterByCourseYear.set(key, resolveCurrentSemester(timing));
        }),
      );

      // A period tied to a mid exam (Mid 1 / Mid 2) is on this faculty's week only while that mid's teaching stretch
      // runs: once Mid 1 begins, the Mid 1 periods are gone and the faculty read Free there (lib/timetable/slotScope.ts).
      const currentSlots = await activeSlotsOn(
        db, session.collegeId,
        [...rawSlots, ...draftSlots].filter(
          (s) => matchesCurrentSemester(s.semester, currentSemesterByCourseYear.get(`${s.courseId}_${s.year}`) ?? null),
        ),
        istDateKey(),
      );

      // sectionName/courseName for display - Section already carries both
      // (see Section.courseName), so one lookup covers both instead of a
      // separate courses fetch.
      const sectionIds = Array.from(new Set(currentSlots.map((s) => s.sectionId).filter(Boolean)));
      const sectionById = new Map<string, Section>();
      for (let i = 0; i < sectionIds.length; i += 30) {
        const chunk = sectionIds.slice(i, i + 30);
        const chunkSnap = await collegeRef.collection("sections").where(FieldPath.documentId(), "in", chunk).get();
        for (const d of chunkSnap.docs) sectionById.set(d.id, { id: d.id, ...d.data() } as Section);
      }

      // A course-year past its Class-Work End (POSTING_ONLY: exams / posting until the Semester End) still has
      // this semester as its working one, but its classes no longer run - left out (the period reads Free).
      const classWorkEndedOn = new Set<string>();
      for (const [key, timing] of timingByCourseYear) {
        const state = semesterState(timing);
        if (state.phase === "POSTING_ONLY" && state.current) classWorkEndedOn.add(key);
      }

      const slots = currentSlots.filter((s) => !classWorkEndedOn.has(`${s.courseId}_${s.year}`)).map((s) => {
        const section = sectionById.get(s.sectionId);
        return {
          day: s.day,
          periodNumber: s.periodNumber,
          subjectName: s.subjectName,
          courseName: section?.courseName ?? "",
          departmentName: section?.department ?? "",
          year: s.year,
          sectionName: section?.name ?? "",
          isDraft: (s as { isDraft?: boolean }).isDraft === true,
          isDeclared: (s as { isDeclared?: boolean }).isDeclared === true,
          declaredFor: (s as { declaredFor?: string }).declaredFor ?? "",
        };
      });

      // How many periods to draw, and their clock times. Taken from the
      // faculty's OWN course-years so the caller no longer has to choose a
      // course and year purely to shape the grid. Widest one wins, so a
      // faculty teaching a 7-period and an 8-period course-year still sees
      // every period they are booked in.
      let periods: PeriodTiming[] = [];
      for (const timing of timingByCourseYear.values()) {
        if (!timing) continue;
        // Some stored timings key each entry `periodNumber` instead of `period`;
        // the grid matches slots on `period`, so normalise or every cell reads Free.
        const own = (timing.periods && timing.periods.length > 0 ? timing.periods : defaultPeriodTimings(timing))
          .map((p) => ({ ...p, period: p.period ?? (p as { periodNumber?: number }).periodNumber ?? 0 }));
        if (own.length > periods.length) periods = own;
      }
      // No timings at all (or no slots yet): fall back to the widest period
      // the faculty actually appears in, so their booked periods are never
      // hidden by a grid that stops short.
      const maxPeriod = slots.reduce((m, s) => (isAfterCollegePeriod(s.periodNumber) ? m : Math.max(m, s.periodNumber)), 0);
      if (periods.length < maxPeriod) {
        periods = Array.from({ length: maxPeriod }, (_, i) => ({ period: i + 1, startTime: "", endTime: "" }));
      }

      return NextResponse.json({ facultyName, slots, periods });
    }

    return NextResponse.json({ error: "departmentId or facultyId is required" }, { status: 400 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-schedule GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
