export const dynamic = "force-dynamic";

import { withoutCrtReplaced } from "@/lib/timetable/overlay";
import { loadCrtReplacers } from "@/lib/timetable/crtReplace";
import { istDateKey } from "@/lib/attendance/istTime";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { midEndedAssignmentIds, midWindowsOf, slotActiveOn } from "@/lib/timetable/slotScope";
import { createAssignmentWithSlots } from "@/lib/teaching/createAssignment";
import { programmeKindOf, PROGRAMME_SUBJECT_MESSAGE } from "@/lib/programmes/rules";
import { resolveLabForSlot } from "@/lib/labs/labService";
import { AssignmentHasHistoryError, deleteAssignmentWithSlots } from "@/lib/teaching/deleteAssignment";
import { completedSemesterLockError, loadCompletedSemesterLockError, type CompletedSemesterCheckInput } from "@/lib/teaching/assignmentSemester";
import { parseAcademicYearStart } from "@/lib/college/academicSession";
import { hasOpenDraftToday, OPEN_DRAFT_DELETE_MESSAGE } from "@/lib/studentAttendance/openDraft";
import { getAdminDb } from "@/lib/firebase/admin";
import { FieldPath } from "firebase-admin/firestore";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { requiredFacultyCount } from "@/lib/college/facultyRatio";
import { getHodDepartmentScope, canHodEditDepartment, canHodManageAssignment, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyActiveOn, facultyActiveOnAny, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { getActiveSubstitutionsForDates, currentWeekDateKeys } from "@/lib/leave/periodCoverage";
import { loadEffectiveTiming, resolveRequestedSemester, matchesCurrentSemester } from "@/lib/college/semester";
import { inheritedAssignmentDepartmentId } from "@/lib/timetable/sharedYearTiming";
import { isTimetableIncharge, isTimetableInchargeForDepartment } from "@/lib/departments/timetableIncharge";
import { isFacultyAvailable } from "@/types";
import type { CourseYearTiming, Department, SubjectType, TeachingAssignment, TimetableSlot } from "@/types";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { countStudentsOfDepartment } from "@/lib/students/countStudents";
import { assignmentSemesterClassifier, loadSemester } from "@/lib/teaching/assignmentSemester";
import { loadCrtReductions } from "@/lib/crt/server";
import { classRunsOn } from "@/lib/college/semesterPhase";
import { fromStored, istDay } from "@/lib/college/semesterDates";
import { facultyElectiveSlots } from "@/lib/openElectives/slotQueries";
import { loadFacultySlots } from "@/lib/timetable/facultySlots";
import type { ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "HOD",
      "PRINCIPAL",
      "SUPER_ADMIN",
      "PANEL_MEMBER",
      "COLLEGE_STAFF",
      "VICE_PRINCIPAL",
      // View only: a faculty member's teaching load on the Principal's faculty pages (lib/auth/officeView.ts).
      "COLLEGE_OFFICE",
    );

    const { searchParams } = new URL(request.url);
    const deptView = searchParams.get("dept") === "true";
    const requestedFacultyId = searchParams.get("facultyId");
    const sectionId = searchParams.get("sectionId");
    // Course-year-scoped view (e.g. a Timetable Incharge's own narrow "my
    // course & year" page, which - unlike an HOD's dept=true view - has no
    // business seeing the rest of the department's assignments).
    const courseIdParam = searchParams.get("courseId");
    const yearParam = searchParams.get("year");
    // Optional - the Teaching Assignments and Timetable editor pages' own
    // semester picker (see TeachingAssignment.timetableSemester) narrows the
    // section-scoped view down to one semester's assignments; omitted keeps
    // the previous all-assignments-for-this-section behavior unchanged for
    // any caller that hasn't been updated to offer a picker.
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null ? Number(semesterParam) : null;
    // Optional - the Teaching Load grid's own calendar picker, browsing a
    // week other than the current one. Any date within the target week
    // works (see currentWeekDateKeys). Omitted keeps the previous "this
    // calendar week" default.
    const weekParam = searchParams.get("week");
    // Faculty view only: instead of the running semester's week, the slots of a semester whose class work has not
    // started yet (each carries `upcomingFrom`, its Class-Work Start). Nothing is filtered by week / lab dates.
    const upcomingOnly = searchParams.get("upcoming") === "1";
    // Faculty view only: the declared semester timetable from the timetable in-charge with NO weekly modifications
    // (no substitutions, no adjustments, no lab-date / class-day week filtering).
    const declaredOnly = searchParams.get("declared") === "1";
    const freshSlots = searchParams.get("fresh") === "1";

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    let assignmentQuery: FirebaseFirestore.Query = collegeRef.collection("teachingAssignments");
    let childAssignmentQuery: FirebaseFirestore.Query | null = null;
    // Assignments for this HOD's own faculty roster (own department + true
    // sub-departments, never a managed/grouped branch's roster - see
    // facultyManageableDepartmentNames) regardless of which department or
    // year the section actually belongs to. Needed because a faculty
    // assignment request (see api/college/faculty-assignment-requests) can
    // lend one of this HOD's own people out to teach a completely unrelated
    // department's section, for a year this HOD has no edit access to at all
    // - the department/child/managed queries above only ever surface
    // assignments for sections this HOD can edit, so without this a lent-out
    // faculty member's teaching load silently vanished from their own
    // department's "Current Assignments" list. One query per roster chunk
    // (Firestore "in" caps at 30, same limit already accepted elsewhere in
    // this file for department-name lists).
    const rosterAssignmentQueries: FirebaseFirestore.Query[] = [];
    let timetableSlots: (TimetableSlot & { id: string })[] = [];
    // True for the "my own teaching load" view (a faculty looking at themselves, or an HOD/Principal
    // looking up one faculty) - the only view a lab's per-faculty teaching dates apply to.
    let isFacultyView = false;
    // The faculty whose timetable this is (faculty view only) - their elective group periods are added below.
    let electiveFacultyId = "";
    // The faculty view's course-year timings (keyed `${courseId} ${year}`), for the week's class-day check below.
    const timingByCourseYear = new Map<string, CourseYearTiming | null>();
    // Populated only for the deptView HOD branch below - needed to year-gate
    // childAssignmentQuery's results (a managed branch's own non-shared years
    // must never surface to its manager - see canHodEditDepartmentYear).
    let hodScopeForYearGate: Awaited<ReturnType<typeof getHodDepartmentScope>> | null = null;
    let allDepartmentsForYearGate: (DepartmentYearRow & Pick<Department, "name">)[] = [];
    let catalogIdByCourseId = new Map<string, string | undefined>();

    const callerRoles = new Set([session.role, ...(session.roles ?? [])]);
    const isCollegeLeader = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE"].some((r) => callerRoles.has(r));

    if (sectionId) {
      if (!isCollegeLeader) {
        const secSnap = await collegeRef.collection("sections").doc(sectionId).get();
        if (secSnap.exists) {
          const sec = secSnap.data() as { department?: string; courseId?: string; year?: number; facultyInchargeUid?: string };
          if (callerRoles.has("HOD")) {
            const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
            const [deptDocs, courseDocs] = await Promise.all([
              cachedCollectionDocs(db, session.collegeId, "departments"),
              cachedCollectionDocs(db, session.collegeId, "courses"),
            ]);
            const allDepts = deptDocs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
            const catId = courseDocs.find((c) => c.id === sec.courseId)?.data()?.catalogId as string | undefined;
            const owns = sec.department && sec.year != null && canHodEditDepartmentYear(scope, allDepts, sec.department, sec.year, catId);
            if (!owns) {
              const mineNames = new Set([...scope.ownDepartmentNames, ...scope.childDepartmentNames]);
              const lendReqSnap = await collegeRef.collection("facultyAssignmentRequests").where("sectionId", "==", sectionId).get();
              const lends = lendReqSnap.docs.some((d) => mineNames.has(String(d.get("targetDepartmentName") ?? "")));
              if (!lends) return NextResponse.json({ error: "Section is not in your department scope" }, { status: 403 });
            }
          } else {
            const isClassIncharge = sec.facultyInchargeUid === session.uid;
            const isIncharge = !!(sec.courseId && sec.year != null && await isTimetableIncharge(db, session.collegeId, session.uid, sec.courseId, sec.year));
            let lends = false;
            if (!isClassIncharge && !isIncharge) {
              const lendReqSnap = await collegeRef.collection("facultyAssignmentRequests").where("sectionId", "==", sectionId).get();
              const targetDepts = Array.from(new Set(lendReqSnap.docs.map((d) => String(d.get("targetDepartmentName") ?? "")).filter(Boolean)));
              const checks = await Promise.all(targetDepts.map((deptName) => isTimetableInchargeForDepartment(db, session.collegeId, session.uid, deptName)));
              lends = checks.some(Boolean);
            }
            if (!isClassIncharge && !isIncharge && !lends) {
              return NextResponse.json({ error: "You do not have access to this section's assignments" }, { status: 403 });
            }
          }
        }
      }
      assignmentQuery = assignmentQuery.where("sectionId", "==", sectionId);
    } else if (courseIdParam && yearParam) {
      const yr = Number(yearParam);
      if (!isCollegeLeader) {
        if (callerRoles.has("HOD")) {
          const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
          const [deptDocs, courseSnap] = await Promise.all([
            cachedCollectionDocs(db, session.collegeId, "departments"),
            collegeRef.collection("courses").doc(courseIdParam).get(),
          ]);
          const allDepts = deptDocs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
          const cData = courseSnap.data() as { departmentId?: string; catalogId?: string } | undefined;
          const deptName = allDepts.find((d) => d.id === cData?.departmentId)?.name ?? "";
          if (!deptName || !canHodEditDepartmentYear(scope, allDepts, deptName, yr, cData?.catalogId)) {
            return NextResponse.json({ error: "Course and year are outside your department scope" }, { status: 403 });
          }
        } else {
          const ok = await isTimetableIncharge(db, session.collegeId, session.uid, courseIdParam, yr);
          if (!ok) {
            return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
          }
        }
      }
      assignmentQuery = assignmentQuery.where("courseId", "==", courseIdParam).where("year", "==", yr);
    } else if (deptView && session.role === "HOD") {
      // Resolve HOD's department scope, including any sub-departments. A parent
      // HOD runs the whole tree, so a real sub-department's assignments come
      // back as "primary" - fully editable - matching what the POST/DELETE
      // guards on this same route allow via canHodEditDepartment(). A grouped/
      // managed branch is different: it's only owned for the specific year(s)
      // actually fed to this manager (canHodEditDepartmentYear) - its own
      // later years belong to that branch's own dedicated HOD, never this
      // manager's to see or edit. Without the per-doc gate below, a
      // shared-first-year manager (e.g. Basic Science) saw and could delete
      // EVERY assignment a managed branch (CSE, IT) ever made for ANY year,
      // not just the shared one.
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      hodScopeForYearGate = scope;
      if (scope.ownDepartmentNames.length > 0) {
        assignmentQuery = assignmentQuery.where("department", "in", scope.ownDepartmentNames.slice(0, 30));
      } else {
      // An HOD with no department on file must see nothing - not the whole
      // college, which is what leaving the query unfiltered would return.
        assignmentQuery = assignmentQuery.where("department", "==", "__none__");
      }
      // Sub-departments AND grouped/managed branches (a Sub-HOD manages their
      // branches' assignments; a main HOD rolls up its sub-HODs' branches).
      const ownedDeptNames = [...scope.childDepartmentNames, ...scope.managedDepartmentNames];
      if (ownedDeptNames.length > 0) {
        childAssignmentQuery = collegeRef.collection("teachingAssignments")
          .where("department", "in", ownedDeptNames.slice(0, 30));
      }
      // Departments/courses are needed for the year-gate below regardless of
      // whether a managed/child query exists - the roster query further down
      // reuses the same gate for assignments outside this HOD's own scope.
      const [deptDocs, courseDocs, rosterFacultySnap] = await Promise.all([
        cachedCollectionDocs(db, session.collegeId, "departments"),
        cachedCollectionDocs(db, session.collegeId, "courses"),
        (() => {
          const rosterDeptNames = facultyManageableDepartmentNames(scope);
          return rosterDeptNames.length > 0
            ? collegeRef.collection("facultyMembers").where("department", "in", rosterDeptNames.slice(0, 30)).get()
            : Promise.resolve(null);
        })(),
      ]);
      allDepartmentsForYearGate = deptDocs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
      catalogIdByCourseId = new Map(courseDocs.map((d) => [d.id, (d.data() as { catalogId?: string }).catalogId]));
      if (rosterFacultySnap) {
        // Only faculty currently available for work count as "my roster" for
        // the purposes of finding assignments they hold elsewhere (lent out)
        // - a Resigned/Retired/On Leave faculty member isn't being lent
        // anywhere. Filtered in JS, not a second Firestore "in" clause -
        // Firestore allows only one "in"/"array-contains-any" per query, and
        // the department filter above already uses one.
        const rosterIds = rosterFacultySnap.docs
          .filter((d) => isFacultyAvailable((d.data() as { status?: string }).status))
          .map((d) => d.id);
        for (let i = 0; i < rosterIds.length; i += 30) {
          rosterAssignmentQueries.push(
            collegeRef.collection("teachingAssignments").where("facultyId", "in", rosterIds.slice(i, i + 30))
          );
        }
      }
    } else {
      // Viewing a specific faculty member's assignments - HOD/Principal/SuperAdmin may look up anyone;
      // everyone else (including a faculty viewing their own "Teaching Load") is restricted to themselves.
      isFacultyView = true;
      // Judged on every role the caller holds, not just the one this request
      // resolved to: a Principal/HOD/Vice Principal seat on top of a faculty
      // login can resolve to the faculty role here, and was then handed its
      // OWN teaching load for someone else's resume.
      const VIEW_OTHERS_ROLES = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE"];
      const canViewOthers = [session.role, ...(session.roles ?? [])].some((r) => VIEW_OTHERS_ROLES.includes(r));
      // teachingAssignments/timetableSlots key off the FacultyMember doc id, not
      // the login uid — resolve "myself" through the userUid back-link (see
      // GET /api/college/faculty/me for the same lookup).
      const ownFacultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
      // A specific person was asked for: never quietly answer with the caller's
      // own load instead (that is what mixed into other people's resumes).
      if (requestedFacultyId && !canViewOthers && requestedFacultyId !== ownFacultyId) {
        return NextResponse.json({ error: "You can only view your own teaching load" }, { status: 403 });
      }
      const facultyId = requestedFacultyId && (canViewOthers || requestedFacultyId === ownFacultyId)
        ? requestedFacultyId
        : ownFacultyId;

      assignmentQuery = assignmentQuery.where("facultyId", "==", facultyId);
      electiveFacultyId = facultyId ?? "";

      // The person's whole timetable, shared for 60 s by everyone who looks at it (lib/timetable/facultySlots.ts); ?fresh=1 reads it live.
      const rawOwnSlots = withoutCrtReplaced(
        await loadFacultySlots(db, session.collegeId, facultyId as string, { fresh: freshSlots }),
        istDateKey(), await loadCrtReplacers(db, session.collegeId),
      );
      // A faculty's own slots can span several different courses/years, each
      // with its own independent semester calendar (or none) - resolved once
      // per distinct (courseId, year) pair here (small set for one person)
      // rather than per slot, then used to drop a PRIOR semester's own slots
      // from "my teaching load" the same way every other timetable read
      // does. Keyed by the pair itself (not a joined/re-split string) since
      // courseId is an opaque Firestore doc id that may itself contain "_".
      const distinctCourseYears = new Map<string, { courseId: string; year: number }>();
      for (const s of rawOwnSlots) distinctCourseYears.set(`${s.courseId} ${s.year}`, { courseId: s.courseId, year: s.year });
      const semesterByCourseYear = new Map<string, number | null>();
      for (const [key, { courseId, year }] of distinctCourseYears) {
        // By the semester DATES, so a semester that has ended drops its subjects
        // by itself (see loadSemester).
        const timing = await loadEffectiveTiming(db, session.collegeId, courseId, year);
        timingByCourseYear.set(key, timing);
        // Until its Class-Work End; after it the next semester's (loadSemester), as the Teaching Load lists.
        semesterByCourseYear.set(key, loadSemester(timing));
      }
      // A semester the caller explicitly picked (the Teaching Load semester
      // filter) wins over today's date, so browsing another semester shows its slots.
      const today = istDay(new Date());
      const upcomingStart = (s: TimetableSlot): string | null => {
        if (s.semester == null) return null;
        const ay = (s as { academicYear?: string | null }).academicYear;
        const e = fromStored(timingByCourseYear.get(`${s.courseId} ${s.year}`)?.semesters)
          .find((x) => x.semester === s.semester && (!ay || !x.academicYear || x.academicYear === ay));
        return e && e.classWorkStart > today ? e.classWorkStart : null;
      };
      // The running view also drops another academic year's slots, as the section timetable and every write already do: a
      // published timetable stays on file as history (same section, same semester number, a past cohort), and without this
      // check it showed beside the current one on the person's own sheet - extra subjects in other cells. A semester the
      // caller picked on purpose (browsing history) and the upcoming view keep their own rules.
      const currentAcademicYear = upcomingOnly || (requestedSemester != null && Number.isFinite(requestedSemester))
        ? null
        : await resolveCollegeAcademicYear(db, session.collegeId);
      let ownSlots = upcomingOnly
        ? rawOwnSlots.flatMap((s) => { const from = upcomingStart(s); return from ? [{ ...s, upcomingFrom: from }] : []; })
        : rawOwnSlots.filter((s) =>
            requestedSemester != null && Number.isFinite(requestedSemester)
              ? matchesCurrentSemester(s.semester, requestedSemester)
              : matchesCurrentSemester(s.semester, semesterByCourseYear.get(`${s.courseId} ${s.year}`) ?? null)
                && (currentAcademicYear == null || matchesCurrentAcademicYear((s as { academicYear?: string | null }).academicYear, currentAcademicYear))
          );
      // A period tied to one mid shows only in the weeks of that mid's stretch (lib/timetable/slotScope.ts).
      if (!upcomingOnly && requestedSemester == null) {
        const midWindows = await midWindowsOf(db, session.collegeId, ownSlots);
        const dates = currentWeekDateKeys(weekParam ?? undefined);
        const order = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
        ownSlots = ownSlots.filter((s) => slotActiveOn(s, dates[order.indexOf(s.day)] ?? today, midWindows(s)));
      }

      // The displayed week's approved-leave substitutions - both directions:
      // mark this faculty's own slots that are being covered by someone
      // else, and add synthetic entries for periods THEY are covering for
      // someone else (their own facultyId won't otherwise appear on that
      // slot). Covers every day of that week, not just today - see
      // currentWeekDateKeys. See lib/leave/periodCoverage.ts and the same
      // overlay in GET college/timetable-slots / college/class-leader/timetable.
      // Only ever the week actually being viewed (weekParam, defaulting to
      // this week) - a substitution dated for a different week simply isn't
      // in this set, so it never shows up under the wrong day.
      // Only what this view uses: periods in the sections of the faculty's own slots (marked "covered by someone"), and
      // the periods they cover for others (wherever those are) - not every section with a leave in force.
      const weekKeys = currentWeekDateKeys(weekParam ?? undefined);
      const substitutions = (upcomingOnly || declaredOnly) ? [] : await (async () => {
        const [inOwnSections, coveredByMe] = await Promise.all([
          getActiveSubstitutionsForDates(db, session.collegeId, weekKeys, { sectionIds: Array.from(new Set(ownSlots.map((s) => s.sectionId).filter(Boolean))) }),
          getActiveSubstitutionsForDates(db, session.collegeId, weekKeys, { substituteFacultyId: facultyId }),
        ]);
        const merged = new Map(inOwnSections.map((s) => [s.timetableSlotId, s]));
        for (const s of coveredByMe) if (!merged.has(s.timetableSlotId)) merged.set(s.timetableSlotId, s);
        return [...merged.values()];
      })();
      const substitutionBySlotId = new Map(substitutions.map((s) => [s.timetableSlotId, s]));
      timetableSlots = ownSlots.map((s) => {
        const sub = substitutionBySlotId.get(s.id);
        return sub
          ? { ...s, substituteFacultyId: sub.substituteFacultyId, substituteFacultyName: sub.substituteFacultyName, substituteForName: sub.requesterName, substituteDate: sub.date }
          : s;
      });

      const ownSlotIds = new Set(ownSlots.map((s) => s.id));
      const coveredSubs = substitutions.filter((sub) => sub.substituteFacultyId === facultyId && !ownSlotIds.has(sub.timetableSlotId));
      if (coveredSubs.length > 0) {
        const origSlotSnaps = await db.getAll(...coveredSubs.map((sub) => collegeRef.collection("timetableSlots").doc(sub.timetableSlotId)));
        const origSlotById = new Map(origSlotSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() as TimetableSlot]));
        const origAssignIds = [...new Set([...origSlotById.values()].map((s) => s.assignmentId).filter(Boolean))];
        const origAssignSnaps = origAssignIds.length > 0
          ? await db.getAll(...origAssignIds.map((id) => collegeRef.collection("teachingAssignments").doc(id)))
          : [];
        const origAssignById = new Map(origAssignSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() as TeachingAssignment]));
        for (const sub of coveredSubs) {
          const orig = origSlotById.get(sub.timetableSlotId);
          // The period being covered must still exist where the leave substitution recorded it. A timetable that was
          // republished since (the slot deleted, or moved to another day / period) leaves a stale substitution behind;
          // without this check it showed on the covering person's own timetable as a class with no section or time,
          // "For: <the colleague>", in a period the colleague no longer has either.
          if (!orig || orig.day !== sub.day || orig.periodNumber !== sub.periodNumber) continue;
          const origAssign = orig.assignmentId ? origAssignById.get(orig.assignmentId) : undefined;
          timetableSlots.push({
            id: `substitute_${sub.timetableSlotId}`,
            collegeId: session.collegeId,
            department: orig?.department ?? origAssign?.department ?? "",
            assignmentId: orig?.assignmentId ?? "",
            facultyId,
            facultyName: sub.substituteFacultyName,
            courseId: orig?.courseId ?? origAssign?.courseId ?? "",
            courseName: origAssign?.courseName ?? "",
            year: orig?.year ?? origAssign?.year ?? 0,
            sectionId: orig?.sectionId ?? origAssign?.sectionId ?? "",
            sectionName: origAssign?.sectionName ?? "",
            subjectId: orig?.subjectId ?? origAssign?.subjectId ?? "",
            subjectName: sub.subjectName || orig?.subjectName || "",
            subjectCode: (orig as { subjectCode?: string } | undefined)?.subjectCode ?? origAssign?.subjectCode ?? "",
            shortCode: origAssign?.shortCode ?? "",
            classroom: orig?.classroom ?? "",
            semester: orig?.semester ?? origAssign?.timetableSemester,
            day: sub.day,
            periodNumber: sub.periodNumber,
            createdAt: null as unknown as TimetableSlot["createdAt"],
            updatedAt: null as unknown as TimetableSlot["updatedAt"],
            substituteForName: sub.requesterName,
            substituteDate: sub.date,
          } as TimetableSlot & { id: string });
        }
      }
    }

    const [assignmentsSnap, childAssignmentsSnap, rosterAssignmentsSnaps] = await Promise.all([
      assignmentQuery.get(),
      childAssignmentQuery ? childAssignmentQuery.get() : Promise.resolve(null),
      Promise.all(rosterAssignmentQueries.map((q) => q.get())),
    ]);

    let assignments: (TeachingAssignment & { id: string; accessLevel: "primary" | "secondary" })[] = assignmentsSnap.docs
      .map((d) => ({ id: d.id, ...d.data(), accessLevel: "primary" } as TeachingAssignment & { id: string; accessLevel: "primary" | "secondary" }));
    const seenIds = new Set(assignments.map((a) => a.id));
    if (childAssignmentsSnap) {
      // "primary", not "secondary": a parent HOD owns their sub-departments and
      // may edit and delete these, so the UI must not mark them view-only.
      // A managed branch (never a real sub-department) additionally has to
      // pass the year gate - canHodEditDepartmentYear returns true outright
      // for a real sub-department, so this is a no-op for those.
      for (const d of childAssignmentsSnap.docs) {
        const raw = d.data();
        const gateData = raw as { department?: string; year?: number; courseId?: string };
        if (
          hodScopeForYearGate &&
          !canHodEditDepartmentYear(
            hodScopeForYearGate,
            allDepartmentsForYearGate,
            gateData.department ?? "",
            gateData.year as number,
            catalogIdByCourseId.get(gateData.courseId ?? "")
          )
        ) {
          continue;
        }
        seenIds.add(d.id);
        assignments.push({ id: d.id, ...raw, accessLevel: "primary" } as TeachingAssignment & { id: string; accessLevel: "primary" | "secondary" });
      }
    }
    // This HOD's own faculty, teaching anywhere - including a section/year
    // this HOD has no edit rights over at all (a different department
    // entirely, or a managed branch's own non-shared year), reached via a
    // fulfilled faculty-assignment-request. Every doc here was found BY
    // querying this HOD's own roster's facultyIds (see rosterAssignmentQueries
    // above), so it's always one of their own people - full "primary" access,
    // same as a direct assignment, not just a view. The DELETE handler below
    // grants the matching right (owns the faculty, not just the section).
    for (const snap of rosterAssignmentsSnaps) {
      for (const d of snap.docs) {
        if (seenIds.has(d.id)) continue;
        seenIds.add(d.id);
        assignments.push({ id: d.id, ...d.data(), accessLevel: "primary" } as TeachingAssignment & { id: string; accessLevel: "primary" | "secondary" });
      }
    }
    const colorByAssignment = new Map<string, string>();
    const colorBySectionSubject = new Map<string, string>();
    for (const a of assignments) {
      if (a.cellColor) {
        colorByAssignment.set(a.id, a.cellColor);
        if (a.sectionId && a.subjectId) colorBySectionSubject.set(`${a.sectionId}_${a.subjectId}`, a.cellColor);
      }
    }
    if (requestedSemester != null) {
      assignments = assignments.filter((a) => matchesCurrentSemester(a.timetableSemester, requestedSemester));
    }
    // A CRT period that was taken off is retired (isPast) so its attendance keeps a record to point at; it is not a
    // teaching assignment any more, so it is never listed - not under Current Assignments, not under Previous.
    assignments = assignments.filter((a) => !((a as { crt?: boolean }).crt === true && a.isPast === true));
    assignments.sort((a, b) => {
      const ta =
        a.createdAt && typeof (a.createdAt as { toMillis?: () => number }).toMillis === "function"
          ? (a.createdAt as { toMillis: () => number }).toMillis()
          : new Date(a.createdAt as unknown as string).getTime();
      const tb =
        b.createdAt && typeof (b.createdAt as { toMillis?: () => number }).toMillis === "function"
          ? (b.createdAt as { toMillis: () => number }).toMillis()
          : new Date(b.createdAt as unknown as string).getTime();
      return tb - ta; // descending
    });

    // A lab's faculty teach it on their own dates (set by the section's faculty incharge). In a
    // faculty's Teaching Load, a lab does not show on days outside their dates, and not at all in a
    // week that has none of them.
    if (isFacultyView && !upcomingOnly && !declaredOnly) {
      const weekDates = currentWeekDateKeys(weekParam ?? undefined);
      const dayIndex: Record<string, number> = { MON: 0, TUE: 1, WED: 2, THU: 3, FRI: 4, SAT: 5 };
      const labWindows = await loadLabWindows(
        db, session.collegeId,
        [...assignments, ...timetableSlots].map((x) => ({ sectionId: x.sectionId, subjectId: x.subjectId })),
      );
      timetableSlots = timetableSlots.filter((sl) => {
        const date = weekDates[dayIndex[sl.day] ?? -1];
        return !date || facultyActiveOn(labWindows, sl.sectionId, sl.subjectId, sl.facultyId, date);
      });
      // The week's timetable (Teaching Load, the HOD's individual timetable PDF, the faculty home): a period shows
      // only on a class day of its semester (Class-Work Start .. End) - after Class-Work End (exam weeks, posting
      // only) and between semesters the course-year has no classes, as the HOD dashboard and Mark Attendance
      // already treat it. A course-year with no semester dates keeps every period (classRunsOn = true). A semester
      // picked on the Teaching Load filter shows its whole timetable.
      if (weekParam && requestedSemester == null) {
        // The week a semester's class work BEGINS is shown whole: a timetable that starts on a Wednesday is still the
        // semester's timetable on its Monday and Tuesday. Without this the sheet lost those days (they are before
        // Class-Work Start) while the "upcoming" sheet had them, so the two never matched. Any earlier week still shows
        // nothing for that semester (its upcoming sheet does), and a week after Class-Work End is cut as before.
        const weekFirst = weekDates[0];
        const weekLast = weekDates[weekDates.length - 1];
        const startsThisWeek = (sl: TimetableSlot): string | null => {
          const ay = (sl as { academicYear?: string | null }).academicYear;
          const e = fromStored(timingByCourseYear.get(`${sl.courseId} ${sl.year}`)?.semesters)
            .find((x) => x.semester === sl.semester && (!ay || !x.academicYear || x.academicYear === ay));
          return e && e.classWorkStart >= weekFirst && e.classWorkStart <= weekLast ? e.classWorkStart : null;
        };
        timetableSlots = timetableSlots.filter((sl) => {
          const date = weekDates[dayIndex[sl.day] ?? -1];
          const key = `${sl.courseId} ${sl.year}`;
          if (!date || !timingByCourseYear.has(key) || sl.id.startsWith("substitute_")) return true;
          if (classRunsOn(timingByCourseYear.get(key), date, sl.semester ?? null, (sl as { academicYear?: string | null }).academicYear ?? null)) return true;
          const start = startsThisWeek(sl);
          return start != null && date < start;
        });
      }
      assignments = assignments.filter((a) => facultyActiveOnAny(labWindows, a.sectionId, a.subjectId, a.facultyId, weekDates));
    }

    // Joined onto each assignment/slot at read time only (never stored on
    // either doc - see TeachingAssignment.subjectType/TimetableSlot.
    // subjectType's own doc-comments) so the Timetable editor's Theory/
    // Practical filter and its lab-only split gate work client-side without
    // a separate subjects fetch - same technique as class-leader/timetable/
    // route.ts's own Theory/Lab filter. Chunked by document id (Firestore's
    // "in" caps at 30), same pattern already used elsewhere in this file.
    const subjectIds = new Set<string>();
    for (const a of assignments) if (a.subjectId) subjectIds.add(a.subjectId);
    for (const s of timetableSlots) if (s.subjectId) subjectIds.add(s.subjectId);
    const subjectTypeById = new Map<string, SubjectType | undefined>();
    const subjectIdList = usableDocIds(subjectIds);
    for (let i = 0; i < subjectIdList.length; i += 30) {
      const chunk = subjectIdList.slice(i, i + 30);
      const chunkSnap = await collegeRef.collection("subjects").where(FieldPath.documentId(), "in", chunk).get();
      for (const d of chunkSnap.docs) subjectTypeById.set(d.id, (d.data() as { type?: SubjectType }).type);
    }
    // Additive: `semesterEnded` on a finished semester's assignment (Teaching Load lists it under Previous).
    const semesterStatus = assignmentSemesterClassifier(db, session.collegeId);
    const midEnded = await midEndedAssignmentIds(db, session.collegeId);
    const ended = await Promise.all(assignments.map(async (a) => !a.isPast && (midEnded.has(a.id) || (await semesterStatus(a)) === "ENDED")));
    // Additive: `crtReducedHours` on a subject whose period(s) CRT replaces - the Teaching Load shows hoursPerWeek less this.
    const crtReduced = await loadCrtReductions(db, session.collegeId);
    assignments = assignments.map((a, i) => ({ ...a, subjectType: a.subjectId ? subjectTypeById.get(a.subjectId) : undefined, ...(ended[i] ? { semesterEnded: true } : {}), ...(crtReduced.get(a.id) ? { crtReducedHours: crtReduced.get(a.id) } : {}) })) as typeof assignments;
    timetableSlots = timetableSlots.map((s) => {
      const cellColor =
        s.cellColor ??
        colorByAssignment.get(s.assignmentId) ??
        (s.sectionId && s.subjectId ? colorBySectionSubject.get(`${s.sectionId}_${s.subjectId}`) : undefined);
      return {
        ...s,
        ...(cellColor ? { cellColor } : {}),
        subjectType: s.subjectId ? subjectTypeById.get(s.subjectId) : undefined,
      };
    });

    // The faculty's own elective group periods (their batches only) - an extra key; `assignments` / `timetableSlots`
    // are untouched, so teaching load never counts them. Only for periods of a semester still running.
    const electiveSlots: ElectiveSlotDoc[] = [];
    if (isFacultyView && electiveFacultyId) {
      const today = istDay(new Date());
      for (const s of await facultyElectiveSlots(db, session.collegeId, electiveFacultyId, null, { fresh: freshSlots })) {
        const m = s.memberSections?.[0];
        const timing = m ? await loadEffectiveTiming(db, session.collegeId, m.courseId, m.year) : null;
        if (upcomingOnly) {
          // The upcoming sheet lists every period of a semester whose class work has not started - the elective periods too
          // (the sheet used to leave them out, so a person's electives were missing from it).
          const e = s.semester == null ? undefined : fromStored(timing?.semesters).find((x) => x.semester === s.semester && (!s.academicYear || !x.academicYear || x.academicYear === s.academicYear));
          if (e && e.classWorkStart > today) electiveSlots.push({ ...s, upcomingFrom: e.classWorkStart } as ElectiveSlotDoc);
          continue;
        }
        if (matchesCurrentSemester(s.semester, loadSemester(timing))) electiveSlots.push(s);
      }
    }

    return NextResponse.json({ assignments, timetableSlots, electiveSlots });
  } catch (err) {
    if (err instanceof AssignmentHasHistoryError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (
      err instanceof Error &&
      (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")
    ) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/teaching-assignments GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Two independent creation shapes share this collection (see subjects/route.ts for
// the same pattern): course/section-scoped (HOD Sections/Timetable flow - courseId +
// sectionId + subjectId, also stages timetable slots) and semester-scoped (HOD
// Teaching Assignments page - academicYear + semester, no section link).
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as {
      facultyId: string;
      facultyName?: string;
      courseId?: string;
      sectionId?: string;
      subjectId: string;
      academicYear?: string;
      semester?: number;
      section?: string;
      hoursPerWeek?: number;
      totalHoursAllotted?: number;
      // allowSplit - explicit per-slot opt-in for a split period (two+
      // subjects/faculty sharing one section+day+period). Only set by a
      // deliberate "add another subject to this period" action; omitted
      // (the default) keeps today's section-conflict rejection below.
      slots?: { day: string; periodNumber: number; classroom?: string; allowSplit?: boolean; labBatch?: string; labId?: string }[];
      // Course/section-scoped only - which of the course-year's configured
      // semesters (see lib/college/semester.ts) this assignment and its
      // slots are for. Omitted when the course-year has none configured, or
      // to fall back to whichever semester today's date resolves to.
      timetableSemester?: number;
      isPast?: boolean;
      assignmentAcademicYear?: string;
      assignmentSemester?: string;
      passPercentage?: number;
      studentFeedback?: number;
    };

    // `body.facultyName`, if sent, is deliberately ignored below - the display
    // name is always resolved server-side from the faculty record itself
    // (resolvedFacultyName / facultyDisplayName(faculty)), never trusted from the client.
    const { facultyId, courseId, sectionId, subjectId } = body;
    if (!facultyId || !subjectId) {
      return NextResponse.json({ error: "facultyId and subjectId are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    if (body.isPast && (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF")) {
      return NextResponse.json({ error: "Timetable Incharges cannot create historical (isPast) assignments." }, { status: 403 });
    }

    if (courseId && sectionId) {
      const [courseSnap, sectionSnap, subjectSnap] = await Promise.all([
        collegeRef.collection("courses").doc(courseId).get(),
        collegeRef.collection("sections").doc(sectionId).get(),
        collegeRef.collection("subjects").doc(subjectId).get(),
      ]);
      if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
      if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      if (!subjectSnap.exists) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });

      const course = courseSnap.data() as { name: string; departmentId: string; catalogId?: string };
      const section = sectionSnap.data() as { name: string; year: number; department: string };
      const subject = subjectSnap.data() as { name: string; code: string; shortCode?: string; hoursPerWeek: number };
      if (programmeKindOf(subjectSnap.data()?.category)) return NextResponse.json({ error: PROGRAMME_SUBJECT_MESSAGE }, { status: 409 });

      // Server-computed, never trusting whatever `facultyName` the client sent -
      // legalName only (facultyDisplayName()).
      const facultyMemberSnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
      if (!facultyMemberSnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      const resolvedFacultyName = facultyDisplayName(facultyMemberSnap.data() as { legalName?: string });

      // Derive whether this is legitimately a past/archived semester: an active or upcoming live semester cannot
      // bypass Office-Only or Resigned/Retired checks simply by sending isPast: true from the client.
      const effectiveTiming = await loadEffectiveTiming(db, session.collegeId, courseId, section.year);
      const currentSemForYear = effectiveTiming ? loadSemester(effectiveTiming, new Date()) : null;
      const semEndedLock = body.timetableSemester != null
        ? completedSemesterLockError({ courseId, year: section.year, timetableSemester: body.timetableSemester }, effectiveTiming)
        : null;
      const targetIsLiveSemester =
        body.timetableSemester == null
          ? currentSemForYear != null
          : !semEndedLock;
      const honorPastBypass = !!body.isPast && !targetIsLiveSemester;

      if (!honorPastBypass) {
        const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId });
        if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
        if (!isFacultyAvailable((facultyMemberSnap.data() as { status?: string }).status)) {
          return NextResponse.json({ error: "This faculty member is not currently available for teaching assignments" }, { status: 409 });
        }
      }

      // A parent department's HOD has full control over their own department and
      // every sub-department beneath it, so both the section and the faculty may
      // come from any of them (e.g. a shared Basic Science section staffed with a
      // BS-Physics specialist). A sub-HOD, having no children, is still limited to
      // their own department. A managed branch (e.g. CSE, IT) is narrower still -
      // only the specific year(s) actually fed to this manager (canHodEditDepartmentYear),
      // never the branch's own later years, which belong to that branch's own
      // dedicated HOD to staff.
      if (session.role === "HOD") {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        const deptsSnap = await collegeRef.collection("departments").get();
        const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
        if (!canHodEditDepartmentYear(scope, allDepartments, section.department, section.year, course.catalogId)) {
          return NextResponse.json(
            { error: "Section is not in your department, one of your sub-departments, or a year your department manages" },
            { status: 403 },
          );
        }

        const facultyDept = (facultyMemberSnap.data() as { department?: string }).department ?? "";
        // A sub-department (e.g. "DS" under "Artificial Intelligence") may
        // also staff a subject with a faculty member filed directly under its
        // own main/parent department - mirrors the same allowance already
        // made for the picker itself (api/college/faculty's includeParent).
        const facultyInParentDept = allDepartments.some((d) =>
          scope.ownDepartmentNames.includes(d.name)
          && allDepartments.find((p) => p.id === d.parentDepartmentId)?.name === facultyDept
        );
        if (!canHodEditDepartment(scope, facultyDept) && !facultyInParentDept) {
          return NextResponse.json({ error: "Faculty must be in your department or one of your sub-departments" }, { status: 403 });
        }
      } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
        // Co-editor, not a handoff - a faculty member only reaches here at all
        // if the HOD delegated THIS exact course-year's Timetable/Teaching
        // Assignments to them (see lib/departments/timetableIncharge.ts).
        // Never grants access to any other course-year, even one they'd
        // otherwise be scoped to via their own department.
        const ok = await isTimetableIncharge(db, session.collegeId, session.uid, courseId, section.year);
        if (!ok) {
          return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
        }
      }

      // Which of the course-year's configured semesters (if any) this
      // assignment and its slots belong to - resolved/validated once here,
      // then stamped onto everything this request writes below, so a
      // Semester 2 booking can never silently land under the wrong semester.
      const semesterResult = await resolveRequestedSemester(db, session.collegeId, courseId, section.year, body.timetableSemester ?? null, undefined, { forWrite: !body.isPast });
      if (!semesterResult.ok) {
        return NextResponse.json({ error: semesterResult.error }, { status: 400 });
      }
      const timetableSemester = semesterResult.semester;
      // This session - a Section is a fixed year-slot a new cohort occupies
      // every academic year (see Section.batch's own doc-comment), so a slot
      // booked here has to be tagged and conflict-checked against the SAME
      // session's own slots, never a past cohort's - see
      // lib/college/academicSession.ts's own doc-comment.
      const currentAcademicYear = await resolveCollegeAcademicYear(db, session.collegeId);

      // Server-side legitimacy check: this subject must actually have been
      // assigned to this department via Assign to Semester before it can be
      // staffed here - previously unchecked (this route only verified "does
      // the Subject document exist", never "was it curricularly assigned to
      // THIS department"). The UI (TeachingAssignmentsEditor's
      // assignedSubjects) already restricts the picker to exactly this set,
      // but that's never a substitute for a server-side guard (see
      // CLAUDE.md's own "nav visibility is never security" rule - the same
      // applies to form-option visibility). Skipped for a historical
      // (isPast) record - those document what actually happened, which may
      // reference an assignment since removed or changed, same exemption
      // the conflict checks below already give it.
      //
      // The exact-semester match is enforced ONLY when the caller explicitly
      // picked one (body.timetableSemester != null - a real semester-aware
      // picker, e.g. this branch's own section/timetable flow). When it
      // wasn't sent, `timetableSemester` above already fell back to
      // resolveCurrentSemester's date-window guess (see resolveRequestedSemester),
      // which returns null whenever "today" doesn't land inside any
      // configured semester's date range - a real, common gap (dates not
      // configured precisely, staffing during a break, pre-staffing ahead of
      // the semester's start). SubjectSemesterAssignment.semester is never
      // null, so requiring an exact match there would reject every
      // legitimate assignment made through a caller with no semester picker
      // at all (components/faculty/TeachingAssignmentsEditor.tsx, the HOD
      // Faculty Profile editor - confirmed it never sends timetableSemester).
      // Existence of the assignment (this subject IS this department's
      // curriculum) is the one guarantee always enforced.
      if (!body.isPast) {
        // SubjectInstanceService keys a live instance `${subjectId}_${departmentId}_${semester}`
        // (a subject can be a separate live instance in two semesters at once - see
        // that service's own doc-comment), and only ever DELETES the old
        // no-semester key as one-time migration cleanup, never recreates it - so
        // a single doc().get() on that old key missed every instance made
        // through the current Assign to Semester flow. Query by subjectId+departmentId
        // instead, matching how the record is actually keyed today.
        // Instances of this subject under `deptId` that belong to this
        // section's year - a Year 2 subject can't be staffed in a Year 3
        // section. Instances predating the year field carry none and are
        // accepted as before.
        const otherYears = new Set<number>();
        const instancesFor = async (deptId: string) => {
          const snap = await collegeRef.collection("subjectSemesterAssignments")
            .where("subjectId", "==", subjectId)
            .where("departmentId", "==", deptId)
            .get();
          return snap.docs.filter((d) => {
            const y = (d.data() as { year?: number }).year;
            if (y == null || Number(y) === Number(section.year)) return true;
            otherYears.add(Number(y));
            return false;
          });
        };
        let instanceDocs = await instancesFor(course.departmentId);
        let deptsForLookup: (Department & { id: string })[] | null = null;
        const loadDepts = async () => {
          deptsForLookup ??= (await collegeRef.collection("departments").get())
            .docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (Department & { id: string })[];
          return deptsForLookup;
        };
        // A sub-department's section may run on its PARENT's Course doc
        // (sections/route.ts POST allows course.departmentId === parent), but
        // Course Structure / Assign to Semester files that sub-department's
        // subjects under the sub-department itself - so look under the
        // section's own department too before concluding "not assigned".
        if (instanceDocs.length === 0) {
          const sectionDeptId = (await loadDepts()).find((d) => d.name === section.department)?.id;
          if (sectionDeptId && sectionDeptId !== course.departmentId) {
            instanceDocs = await instancesFor(sectionDeptId);
          }
        }
        // Same shared-year gap as CourseYearTiming (see
        // lib/college/semester.ts's loadEffectiveTiming): a branch reached
        // through a shared-first-year manager (e.g. "BSM-CSE-A") is keyed
        // under the BRANCH's own department here, but Assign to Semester
        // curricularly assigns a shared year's subjects to the MANAGING
        // department (Basic Science Maths), never to every branch it feeds
        // individually - so the exact-department lookup above finds nothing
        // even though the subject genuinely was assigned for this year.
        if (instanceDocs.length === 0) {
          const inheritedDeptId = inheritedAssignmentDepartmentId(course, section.year, await loadDepts());
          if (inheritedDeptId) {
            instanceDocs = await instancesFor(inheritedDeptId);
          }
        }
        if (instanceDocs.length === 0) {
          return NextResponse.json(
            {
              error: otherYears.size > 0
                ? `This subject is assigned to Year ${Array.from(otherYears).sort().join(", ")} for this department, not Year ${section.year}.`
                : "This subject hasn't been assigned to this department's semester yet - use Assign to Semester first.",
            },
            { status: 400 },
          );
        }
        const inRequestedSemester = (docs: typeof instanceDocs) =>
          docs.some((d) => (d.data() as { semester?: number }).semester === timetableSemester);
        // The fallbacks above only run when NOTHING was found under the first department. A subject that sits in
        // several semesters / departments (a shared non-teaching one such as Counselling) is often found there
        // in ANOTHER semester while the requested semester's copy is filed under the section's own department,
        // a sub-department, or targeted at this branch (secondaryDepartmentNames) - the Subject Allocation page
        // offers it for that semester, so look across every place such a copy can be filed before refusing.
        if (body.timetableSemester != null && !inRequestedSemester(instanceDocs)) {
          const depts = await loadDepts();
          const deptIds = new Set<string>([course.departmentId]);
          const sectionDeptId = depts.find((d) => d.name === section.department)?.id;
          if (sectionDeptId) deptIds.add(sectionDeptId);
          const inheritedDeptId = inheritedAssignmentDepartmentId(course, section.year, depts);
          if (inheritedDeptId) deptIds.add(inheritedDeptId);
          const all = await collegeRef.collection("subjectSemesterAssignments").where("subjectId", "==", subjectId).get();
          const wider = all.docs.filter((d) => {
            const x = d.data() as { departmentId?: string; year?: number; secondaryDepartmentNames?: string[] };
            if (x.year != null && Number(x.year) !== Number(section.year)) return false;
            return (!!x.departmentId && deptIds.has(x.departmentId)) || (x.secondaryDepartmentNames ?? []).includes(section.department);
          });
          if (inRequestedSemester(wider)) instanceDocs = wider;
        }
        if (body.timetableSemester != null && !inRequestedSemester(instanceDocs)) {
          return NextResponse.json(
            { error: "This subject is assigned to a different semester for this department - check Assign to Semester." },
            { status: 400 },
          );
        }
      }

      // Everything below - the duplicate / one-faculty-unless-lab / cell-taken /
      // faculty-clash checks AND the writes - is ONE transaction that first
      // locks this section's guard document (lib/teaching/createAssignment.ts),
      // so two requests landing together can no longer both pass the checks.
      // It is also all-or-nothing: a clashing slot now means nothing was
      // written, where it used to leave the assignment (and any earlier slots)
      // behind under a 409.
      const now = new Date();
      const deptIndex = await loadDepartmentIndex(db, session.collegeId);
      const assignmentDoc = stampDepartmentIds({
        collegeId: session.collegeId,
        facultyId,
        facultyName: resolvedFacultyName,
        department: section.department,
        departmentId: course.departmentId,
        courseId,
        courseName: course.name,
        year: section.year,
        sectionId,
        sectionName: section.name,
        subjectId,
        subjectName: subject.name,
        subjectCode: subject.code,
        ...(subject.shortCode ? { shortCode: subject.shortCode } : {}),
        subjectType: (subject as { type?: SubjectType }).type,
        ...((subject as { isCustom?: boolean; isNonTeachingLoad?: boolean; excludeFromResume?: boolean; type?: string }).isCustom ||
        (subject as { type?: string }).type === "NON_TEACHING" ||
        (subject as { isNonTeachingLoad?: boolean }).isNonTeachingLoad ||
        (subject as { excludeFromResume?: boolean }).excludeFromResume
          ? { excludeFromResume: true }
          : {}),
        ...((subject as { type?: string }).type === "NON_TEACHING" || (subject as { isNonTeachingLoad?: boolean }).isNonTeachingLoad
          ? { isNonTeachingLoad: true }
          : {}),
        hoursPerWeek: body.hoursPerWeek != null ? Number(body.hoursPerWeek) : subject.hoursPerWeek,
        assignedBy: session.uid,
        assignedByName: session.role,
        createdAt: now,
        updatedAt: now,
        assignmentAcademicYear: body.assignmentAcademicYear ?? "",
        assignmentSemester: body.assignmentSemester ?? "",
        ...(timetableSemester != null ? { timetableSemester } : {}),
        ...(body.isPast ? {
          isPast: true,
          ...(body.passPercentage != null ? { passPercentage: Number(body.passPercentage) } : {}),
          ...(body.studentFeedback != null ? { studentFeedback: Number(body.studentFeedback) } : {}),
        } : {}),
      }, deptIndex);

      // A lab named on a slot must exist, be active and be usable by this section's department. Each distinct lab
      // is resolved once; the slot then stores its id and the lab's display name as `classroom`.
      const requestedSlots = body.isPast ? [] : (body.slots ?? []);
      const labsResolved = new Map<string, { labId: string; classroom: string }>();
      for (const labId of new Set(requestedSlots.map((s) => s.labId).filter((id): id is string => typeof id === "string" && id !== ""))) {
        const resolved = await resolveLabForSlot(db, session.collegeId, labId, section.department);
        if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: resolved.status });
        labsResolved.set(labId, resolved.value);
      }
      const slotsToCreate = requestedSlots.map((s) => {
        const lab = s.labId ? labsResolved.get(s.labId) : undefined;
        return lab ? { ...s, labId: lab.labId, classroom: lab.classroom } : s;
      });

      const created = await createAssignmentWithSlots({
        db,
        collegeId: session.collegeId,
        assignment: assignmentDoc,
        facultyId,
        facultyName: resolvedFacultyName,
        sectionId,
        sectionName: section.name,
        subjectId,
        subjectName: subject.name,
        courseId,
        year: section.year,
        department: section.department,
        timetableSemester,
        isPast: !!body.isPast,
        isLab: (subject as unknown as { type?: string }).type === "PRACTICAL",
        slots: slotsToCreate,
        currentAcademicYear,
        writer: session.uid,
        now,
      });
      if (!created.ok) {
        return NextResponse.json({ error: created.error }, { status: 409 });
      }

      await writeAuditLogSafe(db, session.collegeId, {
        action: "TEACHING_ASSIGNMENT_CREATED",
        performedBy: session.uid,
        performedByName: session.email || session.role,
        targetId: created.id,
        details: {
          facultyId, facultyName: resolvedFacultyName, sectionId, sectionName: section.name, subjectId,
          subjectName: subject.name, year: section.year, timetableSemester: timetableSemester ?? null,
          isPast: !!body.isPast, slotCount: created.slotIds.length,
        },
      });

      return NextResponse.json({ id: created.id, slotIds: created.slotIds }, { status: 201 });
    } else if (body.academicYear && body.semester) {
      // This legacy semester-scoped shape (no section/course link) is
      // unrelated to Timetable Incharge delegation - PANEL_MEMBER is only in
      // the allow-list above for the course/section-scoped branch, guarded
      // by isTimetableIncharge there. Reject explicitly here rather than
      // falling through the HOD-only check below unchecked.
      if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
        return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
      }
      const [facultySnap, subjectSnap] = await Promise.all([
        collegeRef.collection("facultyMembers").doc(body.facultyId).get(),
        collegeRef.collection("subjects").doc(body.subjectId).get(),
      ]);

      if (!facultySnap.exists) {
        return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 400 });
      }
      if (!subjectSnap.exists) {
        return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 400 });
      }

      const faculty = facultySnap.data() as { legalName?: string; department?: string; status?: string };
      const subject = subjectSnap.data() as { name?: string; code?: string; shortCode?: string; department?: string; hoursPerWeek?: number };
      if (programmeKindOf(subjectSnap.data()?.category)) return NextResponse.json({ error: PROGRAMME_SUBJECT_MESSAGE }, { status: 409 });
      const currentAcademicYear = await resolveCollegeAcademicYear(db, session.collegeId);
      const reqStart = parseAcademicYearStart(body.academicYear);
      const curStart = parseAcademicYearStart(currentAcademicYear);
      const isHistoricalYear = reqStart != null && curStart != null && reqStart < curStart;
      if (!body.isPast && isHistoricalYear) {
        return NextResponse.json(
          { error: `Academic year ${body.academicYear} has already ended. Completed semester data is kept as history and can't be changed.` },
          { status: 409 },
        );
      }
      if (!body.isPast || !isHistoricalYear) {
        const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId: body.facultyId });
        if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
        if (!isFacultyAvailable(faculty.status)) {
          return NextResponse.json({ error: "This faculty member is not currently available for teaching assignments" }, { status: 409 });
        }
      }

      const dupSnap = await collegeRef.collection("teachingAssignments")
        .where("facultyId", "==", body.facultyId)
        .where("subjectId", "==", body.subjectId)
        .where("academicYear", "==", body.academicYear)
        .where("semester", "==", Number(body.semester))
        .get();
      const targetSec = (body.section ?? "").trim().toUpperCase();
      if (dupSnap.docs.some((d) => String(d.get("section") ?? "").trim().toUpperCase() === targetSec)) {
        return NextResponse.json({ error: "This faculty is already assigned to this subject, semester, and section." }, { status: 409 });
      }

      // HOD may assign within their own department and any sub-department beneath
      // it, for both the faculty and the subject; Principal/Super Admin can cross
      // departments freely.
      if (session.role === "HOD") {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        const facultyDept = faculty.department ?? "";
        const subjectDept = subject.department ?? "";
        if (!canHodEditDepartment(scope, facultyDept) || !canHodEditDepartment(scope, subjectDept)) {
          return NextResponse.json(
            { error: "Faculty/subject must be in your department or one of your sub-departments" },
            { status: 403 },
          );
        }
      }

      const now = new Date();
      const deptIndex = await loadDepartmentIndex(db, session.collegeId);
      const ref = await collegeRef.collection("teachingAssignments").add(stampDepartmentIds({
        collegeId: session.collegeId,
        facultyId: body.facultyId,
        facultyName: facultyDisplayName(faculty),
        subjectId: body.subjectId,
        subjectName: subject.name ?? "",
        subjectCode: subject.code ?? "",
        ...(subject.shortCode ? { shortCode: subject.shortCode } : {}),
        department: subject.department ?? faculty.department ?? "",
        academicYear: body.academicYear,
        semester: Number(body.semester),
        section: body.section ?? "",
        hoursPerWeek: body.hoursPerWeek ?? subject.hoursPerWeek ?? 0,
        ...(body.totalHoursAllotted != null ? { totalHoursAllotted: Number(body.totalHoursAllotted) } : {}),
        assignedBy: session.uid,
        assignedByName: session.role,
        createdAt: now,
        updatedAt: now,
      }, deptIndex));

      // Non-blocking ratio reference: surface whether this department is now
      // staffed at/beyond the 1:15 hiring-pipeline ratio, without preventing the
      // assignment (HOD/Principal still decide) - see faculty-requirement route
      // for the same STUDENT_FACULTY_RATIO used during hiring/vacancy sizing.
      let ratioWarning: string | undefined;
      const dept = subject.department ?? faculty.department ?? "";
      if (dept) {
        // Includes shared-first-year students pre-registered to `dept` via
        // secondaryDepartment (department preserved until promotion) - same
        // union sections/route.ts's studentCount aggregation and
        // faculty-requirement's own count use, so this warning isn't
        // undercounting a branch's incoming year-1 cohort.
        // Only the headcount is needed, so the student side is a count()
        // aggregation over that same union (a student matching both fields
        // counted once) instead of reading every matching student document.
        const [totalStudents, assignmentsSnap] = await Promise.all([
          countStudentsOfDepartment(collegeRef.collection("students"), dept),
          collegeRef.collection("teachingAssignments")
            .where("department", "==", dept)
            .where("academicYear", "==", body.academicYear)
            .get(),
        ]);
        const required = requiredFacultyCount(totalStudents);
        const distinctFaculty = new Set(
          assignmentsSnap.docs.map((d) => (d.data() as { facultyId?: string }).facultyId).filter(Boolean)
        );
        if (required > 0 && distinctFaculty.size >= required) {
          ratioWarning = `${dept} now has ${distinctFaculty.size} faculty assigned against a ratio-based requirement of ${required} (1:15 student-faculty ratio).`;
        }
      }

      await writeAuditLogSafe(db, session.collegeId, {
        action: "TEACHING_ASSIGNMENT_CREATED",
        performedBy: session.uid,
        performedByName: session.email || session.role,
        targetId: ref.id,
        details: {
          facultyId: body.facultyId, facultyName: facultyDisplayName(faculty), subjectId: body.subjectId,
          subjectName: subject.name ?? "", academicYear: body.academicYear, semester: Number(body.semester), shape: "SEMESTER_SCOPED",
        },
      });

      return NextResponse.json({ id: ref.id, ...(ratioWarning ? { ratioWarning } : {}) }, { status: 201 });
    } else {
      return NextResponse.json(
        { error: "Either (courseId, sectionId) or (academicYear, semester) is required" },
        { status: 400 }
      );
    }
  } catch (err) {
    if (err instanceof AssignmentHasHistoryError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/teaching-assignments POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { searchParams } = new URL(request.url);
    const assignmentId = searchParams.get("id");
    if (!assignmentId) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("teachingAssignments").doc(assignmentId);

    const assignmentSnap = await ref.get();
    if (!assignmentSnap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    const existing = assignmentSnap.data() as CompletedSemesterCheckInput & { department?: string; year?: number; courseId?: string; facultyId?: string; electiveBatch?: unknown };

    // An elective batch's records (one per section + the load row) go together: removed with the batch's faculty, never singly.
    if (existing.electiveBatch) {
      return NextResponse.json({ error: "This record belongs to an elective batch. Remove the batch's faculty assignment instead." }, { status: 409 });
    }

    if (!existing.isPast) {
      const completedError = await loadCompletedSemesterLockError(db, session.collegeId, existing);
      if (completedError) return NextResponse.json({ error: completedError }, { status: 409 });
    }

    if (session.role === "HOD") {
      const assignmentData = existing;
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const deptsSnap = await collegeRef.collection("departments").get();
      const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
      // A managed branch's own non-shared year is never this manager's to
      // remove either - same canHodEditDepartmentYear gate as POST/GET above.
      // Also allowed when this HOD owns the ASSIGNED FACULTY, even for a
      // section/year they otherwise have no edit rights over - the case a
      // fulfilled faculty-assignment-request creates (lending one of this
      // HOD's own people to an unrelated department's section). The GET
      // route surfaces that assignment to them as fully manageable, not
      // view-only (see rosterAssignmentQueries above), so removal has to
      // actually be allowed here to match, not just displayed as if it were.
      // See canHodManageAssignment's own doc-comment for why this two-part
      // rule is the shared, canonical check (also used by
      // teaching-assignments/[id] PATCH/DELETE).
      let catalogId: string | undefined;
      if (assignmentData.courseId) {
        const courseSnap = await collegeRef.collection("courses").doc(assignmentData.courseId).get();
        catalogId = (courseSnap.data() as { catalogId?: string } | undefined)?.catalogId;
      }
      const canManage = await canHodManageAssignment(db, session.collegeId, scope, allDepartments, assignmentData, catalogId);
      if (!canManage) {
        return NextResponse.json(
          { error: "You can only remove assignments in your own department, its sub-departments, a year your department manages, or one of your own faculty's assignments elsewhere" },
          { status: 403 },
        );
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const assignment = existing;
      const ok = assignment.courseId && assignment.year != null
        && await isTimetableIncharge(db, session.collegeId, session.uid, assignment.courseId, assignment.year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    if (await hasOpenDraftToday(db, session.collegeId, assignmentId)) {
      return NextResponse.json({ error: OPEN_DRAFT_DELETE_MESSAGE }, { status: 409 });
    }

    const removed = await deleteAssignmentWithSlots(db, session.collegeId, assignmentId, session.uid);
    if (removed) {
      const d = removed.data as { facultyId?: string; facultyName?: string; sectionId?: string; sectionName?: string; subjectId?: string; subjectName?: string; year?: number };
      await writeAuditLogSafe(db, session.collegeId, {
        action: "TEACHING_ASSIGNMENT_DELETED",
        performedBy: session.uid,
        performedByName: session.email || session.role,
        targetId: assignmentId,
        details: {
          facultyId: d.facultyId, facultyName: d.facultyName, sectionId: d.sectionId, sectionName: d.sectionName,
          subjectId: d.subjectId, subjectName: d.subjectName, year: d.year, removedSlots: removed.slotCount,
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AssignmentHasHistoryError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/teaching-assignments DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
