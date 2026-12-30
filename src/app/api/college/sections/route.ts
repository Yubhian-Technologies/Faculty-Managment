export const dynamic = "force-dynamic";

import { chunkValues, whereIn, type QueryLike } from "@/lib/firestore/inQuery";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { claimSectionKey, isSectionKeyTaken } from "@/lib/sections/sectionKeys";
import { getSectionStudentCounts } from "@/lib/students/sectionCounts";
import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodEditDepartmentId } from "@/lib/departments/scope";
import { classifySectionForHod, findBranchManager, resolveBranchYearOwner, departmentOwnsYearDirectly, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { getFacultyIdCandidates, resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveDepartmentCourseScope, regulationsForCourseYearByBatch, regulationsForBatchStartYear, isDeclaredFeederFor } from "@/lib/college/academicStructure";
import { parseBatchStartYear, deriveBatch, parseAcademicYearStart, currentAcademicStartYear } from "@/lib/college/academicSession";
import { deriveHodScope } from "@/lib/departments/hodScope";
import { notConfiguredMessage } from "@/lib/college/taughtYears";
import { isNameOrChildAmong } from "@/lib/departments/codeOrNameResolver";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import type { Department, DepartmentCourseScope } from "@/types";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF", "COLLEGE_OFFICE", "EXAM_CELL", "ACADEMICS");
    const { searchParams } = new URL(request.url);
    const yearFilter = searchParams.get("year");
    // Comma-separated when a caller needs every Course doc that represents the
    // SAME catalog programme across departments (e.g. Timetable, which -
    // unlike Sections - queries Firestore directly by courseId rather than
    // fetching everything and grouping client-side by catalogId; see
    // hod/timetable's [courseId]/[year]/page.tsx). A single id keeps the old
    // exact-match query.
    const courseFilterRaw = searchParams.get("courseId");
    const courseFilterIds = courseFilterRaw ? courseFilterRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const departmentIdFilter = searchParams.get("departmentId");
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null ? Number(semesterParam) : null;
    // "Only the sections I am class incharge of", whatever other roles the caller
    // holds. Without it, a faculty member who also holds a more senior role this
    // route accepts (Exam Cell, Academics ...) is resolved to THAT role and gets
    // every section - which made "My class (incharge)" offer sections the report
    // route (which sees them as a plain faculty member) then refuses.
    const inchargeOnly = searchParams.get("inchargeOnly") === "1";
    // `light=1` (dropdowns and screens that never read studentCount): the same sections, without the student counts.
    const light = searchParams.get("light") === "1";

    const db = getAdminDb();
    const sectionsColl = db.collection("colleges").doc(session.collegeId).collection("sections");
    const withCommonFilters = (q: QueryLike): QueryLike => {
      let out = q;
      if (courseFilterIds.length === 1) out = out.where("courseId", "==", courseFilterIds[0]);
      // Multi-course filtering is applied in memory below: `courseId in [...]`
      // multiplies with the department `in` / array-contains-any clauses and
      // exceeds Firestore's 30-term disjunction limit (500 error).
      if (yearFilter) out = out.where("year", "==", Number(yearFilter));
      return out;
    };

    let primaryQuery: QueryLike = sectionsColl;
    // A parent HOD gets full ("primary") access to their own sub-departments'
    // sections too - they own the whole department tree, same as the
    // sub-HOD who runs that sub-department day to day (see
    // assertHodOwnsSection in sections/[id]/route.ts, which mirrors this).
    //
    // An HOD's Sections page also pulls in sections cross-listed to them via
    // `secondaryDepartments` (a different, unrelated top-level department's
    // section feeding this one - e.g. Physics' own year-1 sections feeding
    // Information Technology), read-only - mirroring the students route's
    // own `secondaryQuery`. This grant used to be deliberately excluded here:
    // an earlier version trusted `Section.secondaryDepartments` array
    // membership alone, with no per-year/per-course check, which conflated
    // "years this department actually teaches" with "years some other
    // department has decided to feed it" and could show a cross-listed
    // section for a year the receiving department wasn't actually configured
    // to be fed for. It's safe now because the merge below re-derives the
    // relationship from the feeder DEPARTMENT's own current config
    // (isDeclaredFeederFor - secondaryDepartments AND assignedYears, both
    // catalog-scoped) rather than trusting the section doc's own stored
    // array, so a stale/mismatched section can never slip through. This is
    // scoped to Sections specifically; the students route's own equivalent
    // `secondaryQuery` (keyed off Student.secondaryDepartment) and Teaching
    // Assignments' own cross-listed view are untouched.
    let childDeptQuery: QueryLike | null = null;
    // Candidate sections cross-listed to one of this HOD's own/child
    // departments (Firestore-level filter only - see the merge loop below for
    // the actual per-year/per-course gate via isDeclaredFeederFor).
    let secondaryQueries: QueryLike[] = [];
    // A branch can be BOTH a standalone department with its own dedicated HOD
    // (its own assignedYears, e.g. CIVIL's [2,3,4]) AND grouped under a
    // sub-department for the shared first year (e.g. BS-English managing
    // CIVIL for year 1). The two never overlap in years, so which HOD a given
    // (department, year) section actually belongs to depends on the year, not
    // just the department name - resolveBranchYearOwner below decides that.
    // Populated only for an HOD (this college's departments), and only used
    // when there's an actual managed-branch relationship to disambiguate.
    let hodScope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null = null;
    // Widened beyond DepartmentYearRow with secondaryDepartments - needed by
    // isDeclaredFeederFor (via resolveDepartmentCourseScope) in the secondary
    // merge below, which the other DepartmentYearRow consumers in this file
    // don't require.
    let hodDepartments: (DepartmentYearRow & Pick<Department, "secondaryDepartments">)[] = [];
    const catalogIdByCourseId = new Map<string, string | undefined>();

    // A caller with unrestricted college-wide read access (Principal/VP/Super
    // Admin/Office already see every section regardless of department) can
    // narrow explicitly to one department - resolved through the same
    // shared/managed-branch expansion the HOD scope below uses (deriveHodScope),
    // so a shared first-year department (e.g. "Basic Science") reaches the real
    // branches' own sections instead of matching a courseId/department value no
    // section is ever filed against (see the Timetable page, this param's first
    // caller). Deliberately NOT honored for HOD/PANEL_MEMBER: an HOD's own
    // (no-param) query below already returns their full, correctly
    // owner-checked scope for free - narrowing it further here would need
    // resolveBranchYearOwner redone against an arbitrary requested department
    // rather than the caller's own, so it's simplest and safest not to offer it.
    if (inchargeOnly) {
      // The same candidate ids (login uid, faculty record id) the report route checks.
      const candidateIds = await getFacultyIdCandidates(db, session.collegeId, session.uid);
      primaryQuery = primaryQuery.where("facultyInchargeUid", "in", candidateIds);
    } else if (
      departmentIdFilter &&
      (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL" || session.role === "SUPER_ADMIN" || session.role === "COLLEGE_OFFICE" || session.role === "EXAM_CELL" || session.role === "ACADEMICS")
    ) {
      const deptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
      const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as Department[];
      const namedDept = allDepartments.find((d) => d.id === departmentIdFilter);
      const scopeNames = namedDept
        ? (() => {
            const scope = deriveHodScope(allDepartments, namedDept.name);
            return scope.deptOptions.length > 0 ? scope.deptOptions.map((d) => d.name) : [namedDept.name];
          })()
        : ["__none__"];
      primaryQuery = whereIn(sectionsColl, "department", scopeNames);
    } else if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      hodScope = scope;
      if (scope.ownDepartmentNames.length > 0) {
        primaryQuery = whereIn(primaryQuery, "department", scope.ownDepartmentNames);
      } else {
      // An HOD with no department on file must see nothing - not the whole
      // college, which is what leaving the query unfiltered would return.
        primaryQuery = primaryQuery.where("department", "==", "__none__");
      }
      // Sub-departments (parent HOD) and grouped/managed branches (sub-HOD) are
      // both fully-owned - one `in` query covers both, tagged primary below.
      const ownedDeptNames = [...scope.childDepartmentNames, ...scope.managedDepartmentNames];
      if (ownedDeptNames.length > 0) {
        childDeptQuery = withCommonFilters(whereIn(sectionsColl, "department", ownedDeptNames));
      }
      // array-contains-any takes a limited number of values: one query per chunk, merged below, so none is dropped.
      const secondaryTargets = Array.from(new Set([...scope.ownDepartmentNames, ...scope.childDepartmentNames]));
      secondaryQueries = chunkValues(secondaryTargets, 10)
        .map((targets) => withCommonFilters(sectionsColl.where("secondaryDepartments", "array-contains-any", targets)));
      if (scope.ownDepartmentNames.length > 0) {
        const deptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
        hodDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "secondaryDepartments">)[];
        // A manager can run more than one course with different years (e.g. a
        // sub-department sharing a B.Tech's first year while also running an
        // independent course of its own) - resolveBranchYearOwner below needs
        // each section's own course to resolve ownership against the right
        // one, not always the manager's flat years.
        const coursesSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").get();
        for (const c of coursesSnap.docs) {
          catalogIdByCourseId.set(c.id, (c.data() as { catalogId?: string }).catalogId);
        }
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      // A Timetable Incharge (see TimetableIncharge in src/types/core.ts)
      // fetching every section for their own delegated course-year - NOT
      // scoped to the unrelated "Class Coordinator" facultyInchargeUid field
      // below (a section's own student-facing coordinator, a different
      // feature entirely). Falls through to the Class Coordinator scoping
      // when the caller isn't the Incharge for this exact course-year (or
      // this isn't a single course-year lookup at all).
      let scopedAsIncharge = false;
      if (courseFilterIds.length === 1 && yearFilter) {
        scopedAsIncharge = await isTimetableIncharge(db, session.collegeId, session.uid, courseFilterIds[0], Number(yearFilter));
      }
      if (!scopedAsIncharge) {
        const candidateIds = await getFacultyIdCandidates(db, session.collegeId, session.uid);
        primaryQuery = primaryQuery.where("facultyInchargeUid", "in", candidateIds);
      }
    }

    primaryQuery = withCommonFilters(primaryQuery);

    const [primarySnap, childDeptSnap, secondarySnap] = await Promise.all([
      primaryQuery.get(),
      childDeptQuery ? childDeptQuery.get() : Promise.resolve(null),
      Promise.all(secondaryQueries.map((q) => q.get())).then((snaps) => ({ docs: snaps.flatMap((x) => x.docs) })),
    ]);

    const courseIdSet = courseFilterIds.length > 1 ? new Set(courseFilterIds) : null;
    const inCourses = (d: FirebaseFirestore.QueryDocumentSnapshot) => !courseIdSet || courseIdSet.has(d.data().courseId as string);

    const seenIds = new Set<string>();
    const sections: { id: string; accessLevel: "primary" | "secondary"; [key: string]: unknown }[] = [];
    for (const d of primarySnap.docs.filter(inCourses)) {
      const data = d.data();
      // Own-department match. When this year is claimed by whoever manages the
      // branch elsewhere (a shared first year routed through a common
      // department's sub-department), the section still BELONGS to this
      // department - it just isn't this HOD's to change - so it comes back
      // read-only rather than being hidden.
      //
      // Hiding it was the old behaviour and left a department's own roster
      // looking incomplete: CSE's HOD saw their 2nd/3rd/4th year sections but
      // not the 1st year ones Basic Science runs for them, with nothing to
      // indicate the year existed at all. Write access is unaffected - it is
      // decided independently by assertHodOwnsSection (sections/[id]), which
      // applies this same year-aware owner check on PATCH and DELETE, so a
      // read-only row here cannot be edited even by calling the API directly.
      let accessLevel: "primary" | "secondary" = "primary";
      if (hodScope && hodDepartments.length > 0) {
        const dept = data.department as string;
        // A department that directly claims this year itself is always fully
        // primary, regardless of a manager elsewhere also claiming the same
        // year for it - see departmentOwnsYearDirectly's own doc-comment.
        const ownsDirectly = hodScope.ownDepartmentNames.includes(dept) && departmentOwnsYearDirectly(hodDepartments, dept, data.year as number);
        if (!ownsDirectly) {
          const catalogId = catalogIdByCourseId.get(data.courseId as string);
          const owner = resolveBranchYearOwner(hodDepartments, dept, data.year as number, catalogId);
          if (!hodScope.ownDepartmentNames.includes(owner)) accessLevel = "secondary";
        }
      }
      seenIds.add(d.id);
      sections.push({ id: d.id, ...data, accessLevel });
    }
    if (childDeptSnap) {
      for (const d of childDeptSnap.docs.filter(inCourses)) {
        if (seenIds.has(d.id)) continue;
        const data = d.data();
        const deptName = data.department as string;
        // A direct sub-department (childDepartmentNames) is normally fully
        // owned regardless of year, same as a MANAGED branch's own owned
        // years - but a branch can be BOTH: a true child of one department
        // AND grouped under a DIFFERENT department's managedDepartments for
        // the shared first year (e.g. "data science" is Artificial
        // Intelligence's own child but Year 1 runs under "BASIC SCIENCE
        // ENGLISH"). Mirrors the primarySnap loop's own check above and
        // assertHodOwnsSection's canHodExclusivelyOwnDepartmentYear
        // (sections/[id]/route.ts) - a section never comes back with more
        // read access here than it can actually be edited with there. Shown
        // read-only (not hidden) rather than skipped, same reasoning as the
        // primarySnap loop: a branch's own roster page shouldn't look
        // incomplete just because this year belongs to someone else.
        let accessLevel: "primary" | "secondary" = "primary";
        if (hodDepartments.length > 0) {
          const catalogId = catalogIdByCourseId.get(data.courseId as string);
          // primary: this year is theirs. secondary: a true sub-department whose
          // year a shared-year manager runs (read-only). hidden: reached only via
          // managedDepartments and the year belongs to the branch's own HOD - a
          // manager runs the shared year and nothing else (see classifySectionForHod).
          const visibility = classifySectionForHod(hodScope!, hodDepartments, deptName, data.year as number, catalogId);
          if (visibility === "hidden") continue;
          accessLevel = visibility;
        }
        seenIds.add(d.id);
        sections.push({ id: d.id, ...data, accessLevel });
      }
    }
    if (secondarySnap && hodScope) {
      // Only the specific feeder departments actually present among the
      // matched sections need resolving - hodDepartments already holds every
      // department in the college (fetched above whenever ownDepartmentNames
      // is non-empty, which secondaryQuery itself requires).
      const deptByName = new Map(hodDepartments.map((d) => [d.name ?? "", d]));
      const receivingCandidates = [...hodScope.ownDepartmentNames, ...hodScope.childDepartmentNames];
      for (const d of secondarySnap.docs.filter(inCourses)) {
        if (seenIds.has(d.id)) continue;
        const data = d.data();
        const feederDept = deptByName.get(data.department as string);
        if (!feederDept) continue;
        const catalogId = catalogIdByCourseId.get(data.courseId as string);
        // Re-derive the relationship from the feeder's own current config
        // (not the section doc's stored secondaryDepartments array, which
        // may be stale) - a feeder cross-listed to several branches (e.g.
        // Physics -> IT, ME) only counts for the ones it actually still
        // claims for THIS section's exact year/course.
        const isFed = receivingCandidates.some((name) => isDeclaredFeederFor(feederDept, name, data.year as number, catalogId));
        if (!isFed) continue;
        seenIds.add(d.id);
        sections.push({ id: d.id, ...data, accessLevel: "secondary" });
}
     }

     // Semester filter: sections belong to a course+year, and CourseYearTiming
     // defines which semesters exist for that course-year. Filter sections
     // down to only those whose course-year has the requested semester.
     if (requestedSemester != null && sections.length > 0) {
       const courseYearKeySet = new Set<string>();
       for (const s of sections) {
         courseYearKeySet.add(`${s.courseId as string}|${s.year as number}`);
       }
       // loadEffectiveTiming, not the section's own course alone: a shared first
       // year is configured once on the manager's course (Basic Science), while
       // the branch's sections store the BRANCH's course id - an exact-id lookup
       // dropped every such section whenever a semester was requested.
       const courseYearTimings = await Promise.all(
         Array.from(courseYearKeySet).map(async (k) => {
           const [cId, yStr] = k.split("|");
           const timing = await loadEffectiveTiming(db, session.collegeId, cId, Number(yStr));
           return (timing?.semesters ?? []).map((s) => s.semester);
         })
       );
       const validKeys = new Set(courseYearKeySet);
       let idx = 0;
       for (const k of courseYearKeySet) {
         const semesters = courseYearTimings[idx] ?? [];
         if (!semesters.includes(requestedSemester)) validKeys.delete(k);
         idx++;
       }
       const allSections = [...sections];
       sections.length = 0;
       for (const s of allSections) {
         if (validKeys.has(`${s.courseId}|${s.year}`)) sections.push(s);
       }
     }

     sections.sort((a, b) => {
       const ya = (a.year as number | undefined) ?? 0;
       const yb = (b.year as number | undefined) ?? 0;
       if (ya !== yb) return ya - yb;
       return ((a.name as string | undefined) ?? "").localeCompare((b.name as string | undefined) ?? "");
     });

    // `studentCount` used to be a manually-typed capacity estimate ("Student
    // Intake"); now that rosters are actually imported, overwrite it with the
    // real enrolled count per (department, section, year) instead of trusting
    // the stored field, which nothing writes anymore. The key also includes
    // the section's own cross-listed department (or "" if none): two
    // sections can otherwise share the exact same (department, name, year)
    // when they're cross-listed to different branches - e.g. two "A"s under
    // Basic Science, one feeding CSE and one ECE - and without this, both
    // would be double-counted into a single merged total instead of their
    // own real counts. Also includes `courseId` - a department can run a
    // same-named section under more than one course (see StudentRecord.
    // courseId's doc-comment), and without it a student in one gets
    // double-counted into the other's total too.
    //
    // A shared-first-year student (department = the common department or one
    // of its sub-departments, secondaryDepartment = their real branch) stays
    // filed that way until promotion (see students/[id] PATCH, distribute,
    // distribute-cohort) - so the section they're actually sitting in belongs
    // to secondaryDepartment, not department. Matched via a second query
    // rather than folded into the first, since it's keyed on a different
    // field.
    const deptNames = Array.from(new Set(sections.map((s) => s.department as string).filter(Boolean)));
    if (light) {
      for (const sec of sections) delete sec.studentCount; // never a stale stored number
    } else if (deptNames.length > 0) {
      const countMap = await getSectionStudentCounts(db, session.collegeId, deptNames);

      for (const sec of sections) {
        const secondaryDepts = sec.secondaryDepartments as string[] | undefined;
        const secondary = secondaryDepts?.length === 1 ? secondaryDepts[0].toLowerCase() : "";
        const key = `${sec.department as string}|${sec.name as string}|${sec.year as number}|${secondary}|${(sec.courseId as string | undefined) ?? ""}`;
        sec.studentCount = countMap.get(key) ?? 0;
      }
    }

    return NextResponse.json({ sections });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[sections GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    // Sections are HOD-managed: an HOD (own department, its sub-departments, and
    // any managed branch) creates them; Super Admin retains an override. Reads
    // (GET above) stay open to Principal/VP/Office/Panel.
    const session = await requireCollegeMember("HOD", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as {
      courseId: string;
      name: string;
      year: number;
      batch: string;
      studentCount?: number;
      facultyInchargeUid?: string;
      facultyInchargeName?: string;
      departmentId?: string;
      secondaryDepartment?: string;
      regulation?: string;
      classroomNumber?: string;
    };

    if (!body.courseId || !body.name?.trim() || !body.year || !body.batch?.trim()) {
      return NextResponse.json({ error: "courseId, name, year, batch are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const courseSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").doc(body.courseId).get();
    if (!courseSnap.exists) {
      return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
    }
    const course = courseSnap.data() as { name: string; durationYears: number; departmentId?: string; catalogId?: string };
    if (Number(body.year) < 1 || Number(body.year) > course.durationYears) {
      return NextResponse.json({ error: `Year must be between 1 and ${course.durationYears} for ${course.name}` }, { status: 400 });
    }

    // Normalize the batch to this course's own real duration rather than
    // trusting whatever end year the client sent (or the UI derived off a
    // stale durationYears) - a client that sends a parseable admission year
    // ("2026-..." or just "2026") gets it rewritten to deriveBatch's exact
    // shape; anything that doesn't parse as a leading 4-digit year is kept
    // as-is (already-required non-blank check above still applies), so a
    // legacy/off-format value already saved elsewhere is never hard-rejected
    // here, only new, parseable input is normalized.
    const parsedBatchStart = parseBatchStartYear(body.batch.trim());
    const batch = parsedBatchStart != null ? deriveBatch(parsedBatchStart, course.durationYears) : body.batch.trim();

    // The batch currently occupying this year-slot's curriculum regulation -
    // same validation Subject.regulation uses (against this course's own
    // catalog entry, narrowed to this year), but optional: a course with no
    // regulations assigned yet still lets a section be created (backward
    // compatible), same leniency as everywhere else this pattern shows up.
    let regulation = body.regulation?.trim() || null;
    if (regulation) {
      if (!course.catalogId) {
        return NextResponse.json(
          { error: "This course isn't linked to a Course Catalog entry, so it has no regulations to choose from." },
          { status: 400 },
        );
      }
      const catalogSnap = await db.collection("colleges").doc(session.collegeId).collection("courseCatalog").doc(course.catalogId).get();
      const catalogItem = catalogSnap.exists ? (catalogSnap.data() as { regulationBatches?: Record<string, string>; regulations?: string[] }) : null;
      // Resolved from the ACTUAL submitted batch's own admission year
      // (parsedBatchStart, above) - not from "current session as of now" -
      // so the regulation offered always matches the specific batch being
      // saved, the same way the client pickers (HOD/Academics) resolve it. Falls
      // back to the year+session resolution only for a batch that doesn't
      // parse as a leading 4-digit year (legacy free-typed data), reading
      // the college's real current session the same way the client pickers
      // and teaching-assignments/route.ts do.
      let allowed: string[];
      if (parsedBatchStart != null) {
        allowed = regulationsForBatchStartYear(catalogItem?.regulationBatches ?? {}, parsedBatchStart, catalogItem?.regulations);
      } else {
        // Resolved centrally so this honours the college's own academic-year
        // start day, not the April cutoff this used to assume.
        const asOfStartYear = parseAcademicYearStart(
          await resolveCollegeAcademicYear(db, session.collegeId)
        ) ?? currentAcademicStartYear();
        allowed = regulationsForCourseYearByBatch(catalogItem?.regulationBatches ?? {}, Number(body.year), asOfStartYear, catalogItem?.regulations);
      }
      // Case-insensitive: a regulation code is free-typed once into the
      // Course Catalog (e.g. "R23") and every other picker/legacy-data write
      // since has been free to disagree on casing (e.g. "r23" - see
      // scripts/set-firstyear-batch-regulation.mjs's own lowercase target).
      // Match loosely but store the catalog's own canonical casing, so a
      // regulation the Academics clearly configured never 400s here over case
      // alone, and every section that resolves through here self-heals to
      // the canonical form going forward.
      const canonical = allowed.find((r) => r.toLowerCase() === regulation!.toLowerCase());
      if (!canonical) {
        return NextResponse.json(
          { error: `"${regulation}" isn't offered for Year ${body.year} of ${course.name}. Check Settings > Course Catalog.` },
          { status: 400 },
        );
      }
      regulation = canonical;
    }

    // Reject years the college hasn't opened via Academic Years. Colleges that have
    // never configured any academic years yet are left unrestricted (no doc to check
    // against), so this only enforces once someone has actually set the list up.
    const academicYearsSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("academicYears")
      .get();
    if (!academicYearsSnap.empty) {
      const activeYears = new Set(
        academicYearsSnap.docs
          .map((d) => d.data() as { yearNumber: number; isActive: boolean })
          .filter((y) => y.isActive)
          .map((y) => y.yearNumber)
      );
      if (!activeYears.has(Number(body.year))) {
        return NextResponse.json({ error: `Year ${body.year} is not open for this college` }, { status: 400 });
      }
    }

    // Resolve the owning department: HOD uses their own. Principal/VP/Office
    // pick a department explicitly (a course can be shared by a parent
    // department and its sub-departments, e.g. BS's "B.Sc" course is also
    // used by BS-Physics/BS-Maths - so the course's own departmentId alone
    // can no longer determine which one a new section belongs to). Fall back
    // to deriving it from the course for any older caller that doesn't send
    // departmentId.
    let dept = "";
    // True only when the HOD explicitly named a department they reach via
    // `managedDepartments` (the Sub-Department -> Department cascade) rather
    // than acting on their own department directly. Gates the shared-year
    // fallback below - CSE's own dedicated HOD naming CSE plainly must never
    // get the fallback that lets Basic Science/BS-Maths create CSE's shared
    // first year, even though something elsewhere manages CSE for that year.
    // Super Admin keeps the override (not HOD-scoped, so never restricted here).
    let viaManagedBranch = session.role !== "HOD";
    if (session.role === "HOD") {
      // A parent department's HOD runs its sub-departments too, so they may
      // create a section directly in one by naming it. Omitting departmentId
      // keeps the old behaviour (their own department), which is also all a
      // sub-HOD can ever do.
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (body.departmentId && !canHodEditDepartmentId(scope, body.departmentId)) {
        return NextResponse.json(
          { error: "This department is not yours or one of your sub-departments." },
          { status: 403 },
        );
      }
      viaManagedBranch = !!body.departmentId && scope.managedDepartmentIds.includes(body.departmentId);
      if (body.departmentId) {
        const deptSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("departments").doc(body.departmentId).get();
        dept = (deptSnap.data() as { name?: string } | undefined)?.name ?? "";
      } else if (scope.ownDepartmentNames.length > 1) {
        // Which of this HOD's several departments the section belongs to is
        // no longer implicit - the client must say.
        return NextResponse.json(
          { error: "You manage more than one department - specify which department this section belongs to" },
          { status: 400 },
        );
      } else {
        dept = scope.ownDepartmentNames[0] ?? "";
      }
    } else if (body.departmentId) {
      const deptSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").doc(body.departmentId).get();
      if (!deptSnap.exists) {
        return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
      }
      const deptData = deptSnap.data() as { name?: string; parentDepartmentId?: string };
      if (course.departmentId !== body.departmentId && course.departmentId !== deptData.parentDepartmentId) {
        return NextResponse.json({ error: "Selected course does not belong to this department" }, { status: 400 });
      }
      dept = deptData.name ?? "";
    } else if (course.departmentId) {
      const courseDeptSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").doc(course.departmentId).get();
      dept = (courseDeptSnap.data() as { name?: string } | undefined)?.name ?? "";
    }

    // A department can only hold sections for years the Principal/VP has
    // actually assigned it for this course (Department.courseScopes when the
    // department has a per-course override for it - e.g. an independent
    // M.Tech running years 1-2 under a department whose B.Tech runs 2-4 -
    // else its flat Department.assignedYears; see resolveDepartmentCourseScope)
    // - otherwise the year-allocation feature is purely decorative. This same
    // lookup also validates the section's own cross-listed (secondary)
    // department - a department/sub-department can be configured with several
    // possible destinations (e.g. a shared first-year sub-department feeding
    // both CSE and ECE), but each individual section commits to exactly one,
    // since its whole cohort promotes into that one branch together.
    let secondaryDepartments: string[] = [];
    if (dept) {
      const allDeptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
      const allDepts = allDeptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as
        (DepartmentYearRow & {
          name?: string; secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope>;
          managedDepartments?: string[]; hasSubDepartments?: boolean; parentRunsOwnSections?: boolean;
        })[];
      const deptDoc = allDepts.find((d) => d.name === dept);
      if (deptDoc) {
        // A department the Principal has explicitly flagged as "organizes its
        // sub-departments only, never enrolls students directly" (see
        // Department.parentRunsOwnSections's own doc-comment, src/types/core.ts)
        // must never gain a section of its own - that's exactly the state the
        // flag exists to prevent. Every real Section belongs to one of its
        // sub-departments instead. Applies regardless of how `dept` was
        // resolved above (HOD's own department, an explicit departmentId pick,
        // or the course's fallback) since this is the actual target being
        // written to Section.department below.
        if (deptDoc.hasSubDepartments && deptDoc.parentRunsOwnSections === false) {
          return NextResponse.json(
            {
              error: `"${dept}" doesn't run its own sections - it only organizes its sub-departments. Choose one of its sub-departments instead.`,
            },
            { status: 400 }
          );
        }
        const deptScope = resolveDepartmentCourseScope(deptDoc, course.catalogId);
        let assignedYears = deptScope.assignedYears;
        // A sub-department created by an HOD carries no assignedYears/
        // courseScopes of its own (Principal-only override, stripped from
        // anything HOD-created) - it inherits its parent's instead, same
        // fallback managerEffectiveYears (hodScope.ts) already uses for
        // Sections/Teaching Assignments/Timetable. Without this, targeting a
        // plain sub-department directly (not via a managed branch) silently
        // accepted any year in the course's span.
        if (assignedYears.length === 0 && deptDoc.parentDepartmentId) {
          const parentDoc = allDepts.find((d) => d.id === deptDoc.parentDepartmentId);
          if (parentDoc) {
            assignedYears = resolveDepartmentCourseScope(parentDoc, course.catalogId).assignedYears;
          }
        }
        // An EMPTY list is NOT "unrestricted" (lib/college/taughtYears.ts): a department with no Years
        // Taught for this course can't host any year here, except one its shared-year manager teaches.
        if (!assignedYears.includes(Number(body.year))) {
          // A real branch (e.g. IT) reached through a sub-department's managed
          // grouping (BS-Maths managing IT + CSBS) never carries the shared
          // first year in its OWN "Years Taught" - that's configured on the
          // managing sub-department (or its parent common department) instead.
          // Before rejecting, check whether whoever manages this branch teaches
          // the requested year - if so, this section is exactly that shared-year
          // section and should be allowed. Only applies when the caller actually
          // reached `dept` via that managed-branch relationship (viaManagedBranch) -
          // otherwise this is the branch's own dedicated HOD naming their own
          // department directly, who must stay strictly within their own
          // assignedYears even though someone elsewhere also manages this branch.
          const manager = viaManagedBranch ? findBranchManager(allDepts, dept, course.catalogId) : null;
          const allowedViaManager = manager?.years.includes(Number(body.year)) ?? false;
          if (!allowedViaManager) {
            return NextResponse.json(
              {
                error: assignedYears.length === 0
                  ? notConfiguredMessage(dept, body.year, course.name)
                  : `Your department is not assigned to teach Year ${body.year}`,
              },
              { status: 400 }
            );
          }
        }
        // A section is filed under the course of its own department or its parent's. Another department's
        // course is accepted only for a year that department itself teaches (a shared first year, e.g. Basic
        // Science's Year 1) - otherwise the section lands under a course its subject assignments and
        // teaching-assignment screens never look at (CSE [Cyber Security] Years 2-4 under Basic Science English).
        if (course.departmentId && course.departmentId !== deptDoc.id && course.departmentId !== deptDoc.parentDepartmentId) {
          const courseOwner = allDepts.find((d) => d.id === course.departmentId);
          if (!courseOwner || !resolveDepartmentCourseScope(courseOwner, course.catalogId).assignedYears.includes(Number(body.year))) {
            return NextResponse.json(
              { error: `This course belongs to ${courseOwner?.name ?? "another department"}, which does not teach Year ${body.year}. Choose "${dept}" or its parent department's course.` },
              { status: 400 }
            );
          }
        }
        // Available branches: this department's own configured secondaries
        // (for this course), or - for a sub-department with none of its own -
        // those inherited from its parent, so a sub-HOD can create the shared
        // first-year branch sections.
        let availableSecondaryDepts = deptScope.secondaryDepartments;
        if (availableSecondaryDepts.length === 0 && deptDoc.parentDepartmentId) {
          const parent = allDepts.find((d) => d.id === deptDoc.parentDepartmentId);
          availableSecondaryDepts = parent ? resolveDepartmentCourseScope(parent, course.catalogId).secondaryDepartments : [];
        }
        // Also fold in whatever this department (or, for a parent, one of its
        // own sub-departments) fully manages via managedDepartments - the
        // "grouped/managed branches" model expresses the same cross-listing
        // relationship through a different field than secondaryDepartments
        // (see isConfiguredSecondaryDepartment's doc-comment) - without this,
        // a sub-department that groups branches purely via managedDepartments
        // (no secondaryDepartments of its own) could never actually set a
        // Secondary Department its own dropdown (secondaryDepartmentOptions,
        // RosterFieldInputs.tsx) already offers.
        const ownManaged = deptDoc.managedDepartments ?? [];
        const childManaged = allDepts
          .filter((d) => d.parentDepartmentId === deptDoc.id)
          .flatMap((d) => d.managedDepartments ?? []);
        if (ownManaged.length > 0 || childManaged.length > 0) {
          availableSecondaryDepts = Array.from(new Set([...availableSecondaryDepts, ...ownManaged, ...childManaged]));
        }
        const chosen = body.secondaryDepartment?.trim()
          || (availableSecondaryDepts.length === 1 ? availableSecondaryDepts[0] : "");
        if (chosen) {
          // `chosen` may itself be a sub-department of one of the available
          // branches (e.g. "ECE-VLSI" under "Electronics and Communication
          // Engineering") - the branch being configured is enough, its own
          // sub-departments don't need to be separately, individually
          // configured too (see isNameOrChildAmong's doc-comment).
          const chosenDoc = allDepts.find((d) => d.name === chosen);
          const chosenParentName = chosenDoc?.parentDepartmentId
            ? allDepts.find((d) => d.id === chosenDoc.parentDepartmentId)?.name
            : undefined;
          if (!isNameOrChildAmong(availableSecondaryDepts, chosen, chosenParentName)) {
            return NextResponse.json(
              { error: `"${chosen}" is not one of this department's configured secondary departments` },
              { status: 400 }
            );
          }
          secondaryDepartments = [chosen];
        }
      }
    }

    // Reject an exact duplicate. Within a program a class section is identified
    // by department + course + year + section name, plus its cross-listed branch
    // (a shared first-year department may legitimately run two same-named
    // sections feeding different branches - e.g. Basic Science "A" -> CSE and
    // another "A" -> ECE). Batch is deliberately NOT part of the identity: only
    // one batch occupies a given year at a time, and leaving it out also stops
    // inconsistent batch text ("2025-26" vs "2025-2026") from slipping a real
    // duplicate past this check.
    const sectionName = body.name.trim().toUpperCase();
    const chosenSecondary = (secondaryDepartments[0] ?? "").toLowerCase();
    const siblingSnap = await db.collection("colleges").doc(session.collegeId).collection("sections")
      .where("department", "==", dept)
      .where("courseId", "==", body.courseId)
      .where("year", "==", Number(body.year))
      .get();
    const isDuplicate = siblingSnap.docs.some((d) => {
      const s = d.data() as { name?: string; secondaryDepartments?: string[] };
      return (s.name ?? "").toUpperCase() === sectionName
        && (s.secondaryDepartments?.[0] ?? "").toLowerCase() === chosenSecondary;
    });
    if (isDuplicate) {
      return NextResponse.json(
        {
          error: `Section ${sectionName} already exists for ${dept} Year ${body.year}`
            + `${secondaryDepartments[0] ? ` (feeding ${secondaryDepartments[0]})` : ""}.`,
        },
        { status: 409 }
      );
    }

    // The Class Incharge picker supplies a FacultyMember doc id, but this field
    // is read by comparing against the login uid — resolve it now so the two
    // stay in sync (see resolveFacultyMemberId.ts).
    if (body.facultyInchargeUid) {
      const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId: body.facultyInchargeUid });
      if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
    }
    const facultyInchargeUid = body.facultyInchargeUid
      ? await resolveLoginUidForFacultyMember(db, session.collegeId, body.facultyInchargeUid)
      : null;

    const now = new Date();
    const ref = db.collection("colleges").doc(session.collegeId).collection("sections").doc();

    const deptIndex = await loadDepartmentIndex(db, session.collegeId);
    const sectionDoc = stampDepartmentIds({
      collegeId: session.collegeId,
      department: dept,
      ...(secondaryDepartments.length > 0 ? { secondaryDepartments } : {}),
      courseId: body.courseId,
      courseName: course.name,
      name: sectionName,
      year: Number(body.year),
      batch,
      ...(regulation ? { regulation } : {}),
      ...(body.classroomNumber?.trim() ? { classroomNumber: body.classroomNumber.trim().slice(0, 40) } : {}),
      facultyInchargeUid,
      facultyInchargeName: body.facultyInchargeName ?? "",
      studentCount: body.studentCount != null ? Math.max(0, Number(body.studentCount)) : 0,
      createdAt: now,
      updatedAt: now,
    }, deptIndex);
    // The sibling query above is the fast, friendly check; this lock doc closes
    // the race where two requests both pass it (see lib/sections/sectionKeys.ts).
    try {
      await db.runTransaction(async (tx) => {
        await claimSectionKey(tx, db, session.collegeId, {
          department: dept, courseId: body.courseId, year: Number(body.year), name: sectionName, secondaryDepartment: secondaryDepartments[0] ?? "",
        }, ref);
        tx.set(ref, sectionDoc);
      });
    } catch (e) {
      if (isSectionKeyTaken(e)) {
        return NextResponse.json(
          { error: `Section ${sectionName} already exists for ${dept} Year ${body.year}${secondaryDepartments[0] ? ` (feeding ${secondaryDepartments[0]})` : ""}.` },
          { status: 409 },
        );
      }
      throw e;
    }

    await writeAuditLogSafe(db, session.collegeId, {
      action: "SECTION_CREATED",
      performedBy: session.uid,
      performedByName: session.email || session.role,
      targetId: ref.id,
      details: { name: sectionName, department: dept, year: Number(body.year), courseId: body.courseId, batch },
    });

    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[sections POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
