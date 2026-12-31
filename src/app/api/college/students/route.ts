export const dynamic = "force-dynamic";

import { sectionForNewStudent } from "@/lib/students/sectionForNewStudent";
import { parseMentorParam } from "@/lib/students/mentorFilter";
import { normalizePersonName } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { libraryModulesOf } from "@/lib/library/desk";
import { getAdminDb, getAdminAuth } from "@/lib/firebase/admin";
import { claimStudentRoll, releaseStudentRoll, rollTakenMessage } from "@/lib/students/rollIdentity";
import { studentPasswordError } from "@/lib/students/passwordPolicy";
import { StudentLoginError, provisionStudentLogin } from "@/lib/students/provisionLogin";
import { departmentHistoryEntry } from "@/lib/students/departmentHistory";
import { normalizeRosterDetails } from "@/lib/students/rosterFields";
import { getHodDepartmentScope, canHodEditDepartment } from "@/lib/departments/scope";
import { notConfiguredMessage } from "@/lib/college/taughtYears";
import { resolveBranchYearOwner, resolveFreshmanLandingDepartment, departmentOwnsYearDirectly, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { isConfiguredSecondaryDepartmentOrChild, resolveDepartmentByNameOrCode } from "@/lib/departments/codeOrNameResolver";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveDepartmentCourseScope, resolveCatalogId, freshmanLandingDepartmentNames, departmentClaimsYearItself, type DepartmentWithId } from "@/lib/college/academicStructure";
import { resolveRollupDepartmentNames } from "@/lib/students/departmentRollup";
import { fetchStudentsPage, fetchStudentsByIds, fetchMatchingStudentIds, fetchStudentsForExport, fetchGraduatesPage, fetchGraduatesByIds } from "@/lib/students/paginatedList";
import { withSemesters } from "@/lib/students/semesterOfStudents";
import { normalizeSectionFilter } from "@/lib/students/sectionFilter";
import { fetchPanelStudentsPage } from "@/lib/students/panelPagedList";
import { handleHodStudentsRequest, isHodOnDemandRequest } from "@/lib/students/hodPagedList";
import { isLikelySameUnassignedStudent } from "@/lib/students/duplicateDetection";
import { compareStudentsBySectionThenRoll, sortStudentsForList } from "@/lib/students/listOrder";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { findRollNumberConflict, rollNumberTakenMessage } from "@/lib/students/rollNumberUniqueness";
import { rollNumberUpperOf } from "@/lib/students/loginDefaults";
import { studentListProjector } from "@/lib/students/visibilityServer";
import { validateYearForCourseDuration } from "@/lib/students/rosterValidation";
import { normalizeStudentMobile, studentMobileProblem, reserveStudentMobile, releaseStudentMobile, isStudentMobileTaken } from "@/lib/students/studentMobile";
import type { Course, Section, StudentRecord, StudentStatus, DepartmentCourseScope } from "@/types";
import { stampDepartmentIds } from "@/lib/departments/stampIds";
import { buildDepartmentIndex } from "@/lib/departments/resolve";
import { whereIn, type QueryLike } from "@/lib/firestore/inQuery";
import { StudentPostWrite } from "@/lib/records/postWrite";

const PAGE_SIZES = [10, 20, 30, 50];

// Roles that already see the whole college unscoped (no HOD/PANEL_MEMBER
// fan-out - see the role branching below) - the only ones server-side
// pagination is offered to.
const UNSCOPED_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "LIBRARY"];

// Student ids a client may ask for in one by-id page fetch (a page is at most
// PAGE_SIZES' largest, 50) - and the shape a Firestore auto-id takes, so a
// crafted value can't turn into a different document path.
const MAX_IDS_PER_REQUEST = 50;
function parseIdList(raw: string): string[] {
  return Array.from(new Set(raw.split(",").map((v) => v.trim()).filter((v) => /^[A-Za-z0-9_-]{1,128}$/.test(v)))).slice(0, MAX_IDS_PER_REQUEST);
}

// Sections a PANEL_MEMBER (faculty) is in charge of - students are only visible/
// editable within these. Returns [] if the faculty isn't assigned to any section.
async function getInchargeSections(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  uid: string
): Promise<Section[]> {
  const candidateIds = await getFacultyIdCandidates(db, collegeId, uid);
  const snap = await db
    .collection("colleges")
    .doc(collegeId)
    .collection("sections")
    .where("facultyInchargeUid", "in", candidateIds)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Section);
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "LIBRARY", "COLLEGE_STAFF");
    // Library desk staff: only what the Loans student picker needs.
    if (session.role === "COLLEGE_STAFF") {
      const modules = await libraryModulesOf(session.collegeId, session.uid);
      if (!modules?.some((m) => m === "loans" || m === "reservations")) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
      const snap = await getAdminDb().collection("colleges").doc(session.collegeId).collection("students").select("name", "rollNumber", "status").get();
      return NextResponse.json({ students: snap.docs.filter((d) => d.get("status") !== "GRADUATED").map((d) => ({ id: d.id, ...d.data() })) });
    }
    const { searchParams } = new URL(request.url);
    const sectionFilter = searchParams.get("section");
    const yearFilter = searchParams.get("year");

    const db = getAdminDb();
    // Student Data Visibility: what this role may be sent. Loaded once, on the first list that needs it.
    let projector: ReturnType<typeof studentListProjector> | undefined;
    const project = () => (projector ??= studentListProjector(db, session.collegeId, session.role));
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const studentsColl = collegeRef.collection("students");

    // ── Graduated students (the Graduated view, College Office / Principal) ──
    // Only `status == "GRADUATED"` documents are read - never the whole roster -
    // and the browser receives one page. `graduates=1&ids=a,b,c` fetches just
    // those graduates (later pages, whose ids the list request already returned);
    // without `ids` it's the list request (page/pageSize/search/course/batch).
    // Opt-in via `graduates=1`, so every other caller is untouched.
    if (searchParams.get("graduates") === "1" && UNSCOPED_ROLES.includes(session.role)) {
      const idsParam = searchParams.get("ids");
      if (idsParam !== null) {
        return NextResponse.json({ students: await fetchGraduatesByIds(studentsColl, parseIdList(idsParam)) });
      }
      const pageSizeRaw = Number(searchParams.get("pageSize"));
      const result = await fetchGraduatesPage(studentsColl, {
        page: Math.max(1, Number(searchParams.get("page")) || 1),
        pageSize: PAGE_SIZES.includes(pageSizeRaw) ? pageSizeRaw : 20,
        search: (searchParams.get("search") ?? "").trim().toLowerCase(),
        course: (searchParams.get("course") ?? "").trim(),
        batch: (searchParams.get("batch") ?? "").trim(),
      }, { collegeId: session.collegeId });
      return NextResponse.json(result);
    }

    // ── HOD Students page (paged list, by-id pages, bulk selection, filter meta) ──
    // Opt-in via `page`, `ids`, `selectAll` or `hodMeta` (lib/students/
    // hodPagedList.ts) - every other HOD caller of this endpoint sends none of
    // them and keeps getting the whole scoped `{ students }` list below, unchanged.
    if (session.role === "HOD" && isHodOnDemandRequest(searchParams)) {
      const result = await handleHodStudentsRequest(db, session, searchParams);
      return NextResponse.json(result.body, { status: result.status });
    }

    // Another page of a list already loaded (`pageIds` = that page's ids, from the list's `orderedIds`): reads only
    // those students instead of the whole roster again.
    const pageIds = searchParams.get("pageIds");
    if (pageIds !== null && UNSCOPED_ROLES.includes(session.role)) {
      const rows = (await project())(await fetchStudentsByIds(studentsColl, parseIdList(pageIds)));
      return NextResponse.json({ students: searchParams.get("sem") === "1" ? await withSemesters(db, session.collegeId, rows) : rows });
    }

    // ── One section's roster by its id (Principal / VP / College Admin / College Office Sections pages,
    // components/academics/SectionRoster.tsx) ──
    // Reads the section document and ONLY that section's students - the canonical section match
    // (fetchSectionStudents: department or secondaryDepartment + name + year + courseId, alumni left out) -
    // instead of every same-named section of that year across the college. Returns the section too, so
    // the page needs no whole-college Sections list (with its student counts) to find it. Opt-in via
    // `sectionId`; every other caller is unchanged.
    const sectionIdParam = (searchParams.get("sectionId") ?? "").trim();
    if (sectionIdParam && UNSCOPED_ROLES.includes(session.role)) {
      const sectionSnap = await collegeRef.collection("sections").doc(sectionIdParam).get();
      if (!sectionSnap.exists) {
        return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      }
      const section = { id: sectionSnap.id, ...(sectionSnap.data() as Omit<Section, "id">) } as Section;
      const students = await fetchSectionStudents(collegeRef, {
        department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId || undefined,
      });
      sortStudentsForList(students);
      return NextResponse.json({ section, students: (await project())(students) });
    }

    // ── Server-side paginated listing (College Office / Principal-tier
    // Students page) ────────────────────────────────────────────────────────
    // Opted into only when `page`, `idsOnly`, or `export` is present, so
    // every other existing caller of this endpoint (HOD/PANEL_MEMBER
    // dashboards, section rosters, promotions - none of which send any of
    // these) keeps getting the original, unpaginated `{ students }` shape
    // unchanged.
    if ((searchParams.has("page") || searchParams.has("idsOnly") || searchParams.has("export")) && UNSCOPED_ROLES.includes(session.role)) {
      const search = (searchParams.get("search") ?? "").trim().toLowerCase();

      if (searchParams.get("export") === "1") {
        // Multi-value, comma-separated - unlike the single-value pagination
        // filters above, an export can combine several departments/courses/
        // years at once (e.g. "every 1st and 2nd year B.Tech student across
        // these 3 departments"). An empty/absent param means "no filter on
        // that dimension", not "match nothing".
        const parseList = (name: string) => (searchParams.get(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        const pickedDepartments = parseList("departments");
        const courses = parseList("courses");
        const years = parseList("years").map(Number).filter((n) => Number.isFinite(n));
        // A "no own sections" shared-first-year parent (e.g. VISHNU's "BASIC
        // SCIENCE") never itself houses a student - expand each picked name
        // to include its children too, or exporting by that parent would
        // return nothing (see expandDepartmentNameForRollup's own
        // doc-comment). A no-op for every other department name.
        let departments = pickedDepartments;
        if (pickedDepartments.length > 0) {
          const allDeptsSnap = await collegeRef.collection("departments").get();
          const allDepts = allDeptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentWithId[];
          // Superset of the old flag-gated expansion: a parent that holds
          // nothing (flagged, or with no section under its own name) rolls up
          // to its sub-departments; every other department stays exact.
          const rolled = await Promise.all(pickedDepartments.map((d) => resolveRollupDepartmentNames(collegeRef, allDepts, d)));
          departments = Array.from(new Set(rolled.flat()));
        }
        // Optional (Export Students dialog): only these statuses (a student with none is REGULAR).
        const statuses = parseList("statuses");
        const { students, total, truncated } = await fetchStudentsForExport(studentsColl, { search, departments, courses, years, statuses });
        const rows = (await project())(students);
        // sem=1 (Principal page): each student's running semester, for its "Course and Year of Study" value.
        return NextResponse.json({ students: searchParams.get("sem") === "1" ? await withSemesters(db, session.collegeId, rows) : rows, total, truncated });
      }

      const pickedDepartment = (searchParams.get("department") ?? "").trim();
      // The branch a feeder department's filter is narrowed to - a student's
      // `secondaryDepartment`. Only sent alongside `department`.
      const coreDepartment = (searchParams.get("coreDepartment") ?? "").trim();
      const course = (searchParams.get("course") ?? "").trim();
      const yearParam = searchParams.get("year");
      const year = yearParam ? Number(yearParam) : null;
      // What "All years" means for the picked department - the years it is
      // configured to teach, sent by the page from its own Year dropdown.
      const years = (searchParams.get("years") ?? "").split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
      const studentType = (searchParams.get("studentType") ?? "").trim();
      const status = (searchParams.get("status") ?? "").trim();
      const entryParam = searchParams.get("entry");
      const entry = entryParam === "regular" || entryParam === "lateral" ? entryParam : undefined;
      const rollFrom = (searchParams.get("rollFrom") ?? "").trim();
      const rollTo = (searchParams.get("rollTo") ?? "").trim();
      // A section name, or the "unassigned" marker - narrows the other filters.
      const section = normalizeSectionFilter(searchParams.get("section"));
      // One mentor (login uid) or "no mentor" (lib/students/mentorFilter.ts).
      const mentor = parseMentorParam(searchParams.get("mentor"));

      let departments: string[] = [];
      if (pickedDepartment) {
        const allDeptsSnap = await collegeRef.collection("departments").get();
        const allDepts = allDeptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentWithId[];
        departments = await resolveRollupDepartmentNames(collegeRef, allDepts, pickedDepartment);
      }

      if (searchParams.get("idsOnly") === "1") {
        const ids = await fetchMatchingStudentIds(studentsColl, { departments, coreDepartment, course, year, years, search, entry, studentType, status, rollFrom, rollTo, section, mentor });
        return NextResponse.json({ ids, total: ids.length });
      }

      const page = Math.max(1, Number(searchParams.get("page")) || 1);
      const pageSizeRaw = Number(searchParams.get("pageSize"));
      const pageSize = PAGE_SIZES.includes(pageSizeRaw) ? pageSizeRaw : 20;
      const { students, total, orderedIds, mentorOptions } = await fetchStudentsPage(studentsColl, { page, pageSize, search, departments, coreDepartment, course, year, years, entry, studentType, status, rollFrom, rollTo, section, mentor }, { collegeId: session.collegeId });
      const rows = (await project())(students);
      return NextResponse.json({ students: searchParams.get("sem") === "1" ? await withSemesters(db, session.collegeId, rows) : rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), mentorOptions, ...(searchParams.get("withIds") === "1" ? { orderedIds } : {}) });
    }

    // `labBatches=1` (HOD Students > Edit): only the lab batch labels of one section, for the text box's
    // suggestions. Same scope as the list below; only the fields that scope is decided on are read.
    const labBatchesOnly = searchParams.get("labBatches") === "1";
    const departmentCountsOnly = searchParams.get("departmentCounts") === "1";
    const withCommonFilters = (q: QueryLike): QueryLike => {
      let out = q;
      const selectable = out as QueryLike & { select?: (...fields: string[]) => QueryLike };
      if ((labBatchesOnly || departmentCountsOnly) && selectable.select) out = selectable.select("department", "secondaryDepartment", "year", "course", "section", "labBatch", "name", "rollNumber");
      if (sectionFilter) out = out.where("section", "==", sectionFilter);
      if (yearFilter) out = out.where("year", "==", Number(yearFilter));
      return out;
    };

    let primaryQuery: QueryLike = studentsColl;
    // Only HOD has a narrower-than-college scope with a meaningful "secondary"
    // (view-only) counterpart - either a student pre-registered to this HOD's
    // department while primarily owned by another (e.g. Basic Science), or a
    // student who belongs to one of this HOD's own sub-departments (parent
    // HOD gets automatic view-only access). Every other role here already
    // sees the whole college unscoped, so nothing they see is ever "secondary".
    let secondaryQuery: QueryLike | null = null;
    let childDeptQuery: QueryLike | null = null;
    // A branch can be BOTH a standalone department with its own dedicated HOD
    // (its own assignedYears, e.g. CIVIL's [2,3,4]) AND grouped under a
    // sub-department for the shared first year (e.g. BS-English managing
    // CIVIL for year 1). Which HOD a given (department, year) student
    // actually belongs to depends on the year, not just the department name -
    // resolveBranchYearOwner below decides that. Same shape as the sections
    // route's identical split; kept in sync with it deliberately.
    let hodScope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null = null;
    let hodDepartments: DepartmentYearRow[] = [];

    if (session.role === "PANEL_MEMBER") {
      const sections = await getInchargeSections(db, session.collegeId, session.uid);
      if (sections.length === 0) {
        return NextResponse.json({ students: [] });
      }
      // Opt-in cursor-paged roster (the faculty Students page) - every other
      // PANEL_MEMBER caller omits `paged` and gets the full list below.
      if (searchParams.get("paged") === "1") {
        const limitRaw = Number(searchParams.get("limit"));
        const page = await fetchPanelStudentsPage(studentsColl, sections, {
          sectionId: (searchParams.get("sectionId") ?? "").trim(),
          labBatch: (searchParams.get("labBatch") ?? "").trim(),
          limit: PAGE_SIZES.includes(limitRaw) ? limitRaw : 30,
          cursor: searchParams.get("cursor") ?? "",
          page: Math.max(1, Number(searchParams.get("pageNo")) || 1),
        });
        return NextResponse.json({ ...page, students: (await project())(page.students) });
      }
      // Section *names* aren't unique across years or departments (e.g. "A" exists
      // in both Year 1 and Year 2, and independently in both CSE and AIDS) - a
      // single `where("section", "in", names)` would silently pull in every other
      // year's/department's same-named section too. Match each in-charge section
      // by its exact (department, name, year) triple instead, one query per
      // section, then merge. A department can also run the exact same
      // (department, name, year) triple under two different courses (e.g. a
      // B.Tech "PHYSICS-IT-A" and an independent M.Tech "PHYSICS-IT-A" -
      // StudentRecord.courseId's doc-comment), so the section's own courseId
      // is included too whenever it has one - otherwise a panel member in
      // charge of one would see the other course's students mixed into their
      // roster.
      const sectionSnaps = await Promise.all(
        sections.flatMap((s) => {
          const withCourseId = (q: FirebaseFirestore.Query) => (s.courseId ? q.where("courseId", "==", s.courseId) : q);
          return [
            withCommonFilters(
              withCourseId(studentsColl.where("department", "==", s.department).where("section", "==", s.name).where("year", "==", s.year))
            ).get(),
            // A shared-first-year student in this section stays filed under
            // their common department (preserved until promotion - see
            // students/[id] PATCH) with secondaryDepartment naming this
            // section's real branch instead - catch them too, or a faculty
            // member in charge of a shared-year section would see an empty
            // roster.
            withCommonFilters(
              withCourseId(studentsColl.where("secondaryDepartment", "==", s.department).where("section", "==", s.name).where("year", "==", s.year))
            ).get(),
          ];
        })
      );
      const seen = new Set<string>();
      const students: (Omit<StudentRecord, "id"> & { id: string; accessLevel: "primary" | "secondary" })[] = [];
      for (const snap of sectionSnaps) {
        for (const d of snap.docs) {
          if (seen.has(d.id)) continue;
          seen.add(d.id);
          students.push({ id: d.id, ...(d.data() as Omit<StudentRecord, "id">), accessLevel: "primary" });
        }
      }
      students.sort(compareStudentsBySectionThenRoll);
      return NextResponse.json({ students: (await project())(students) });
    } else if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      hodScope = scope;
      if (scope.ownDepartmentNames.length > 0) {
        primaryQuery = whereIn(primaryQuery, "department", scope.ownDepartmentNames);
        // A shared-first-year student can be pre-registered straight toward a
        // specialization sub-department (e.g. "Cyber Security" under CSE,
        // college/departments secondaryDepartments can now name one directly -
        // see validateSecondaryDepartmentNames's doc-comment), not just the
        // plain parent department - so childDepartmentNames must be included
        // here too, or such a student stays invisible (not even view-only) to
        // the parent HOD who actually governs that sub-department. Still
        // "secondary"/view-only below, same as any other cross-listed match -
        // this only widens WHICH names can match, not the access level.
        const secondaryTargets = Array.from(new Set([...scope.ownDepartmentNames, ...scope.childDepartmentNames]));
        secondaryQuery = withCommonFilters(whereIn(studentsColl, "secondaryDepartment", secondaryTargets));
        const deptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
        hodDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentYearRow[];
      } else {
        // An HOD with no department on file must see nothing - not the whole
        // college, which is what leaving the query unfiltered would return.
        primaryQuery = primaryQuery.where("department", "==", "__none__");
      }
      // Sub-departments (parent HOD) and grouped/managed branches (sub-HOD) are
      // both queried together - a single `in` query covers both - but only
      // sub-departments are unconditionally "primary"; a managed branch is
      // filtered down to the years its manager relationship actually covers
      // below, once we have each student's year.
      const ownedDeptNames = [...scope.childDepartmentNames, ...scope.managedDepartmentNames];
      if (ownedDeptNames.length > 0) {
        childDeptQuery = withCommonFilters(whereIn(studentsColl, "department", ownedDeptNames));
      }
    }

    primaryQuery = withCommonFilters(primaryQuery);

    const [primarySnap, secondarySnap, childDeptSnap] = await Promise.all([
      primaryQuery.get(),
      secondaryQuery ? secondaryQuery.get() : Promise.resolve(null),
      childDeptQuery ? childDeptQuery.get() : Promise.resolve(null),
    ]);

    // A manager can run more than one course with different years (e.g. a
    // sub-department sharing a B.Tech's first year while also running an
    // independent course of its own) - resolveBranchYearOwner below needs
    // each student's own course to resolve ownership against the right one,
    // not always the manager's flat years. StudentRecord has no courseId of
    // its own (see the PANEL_MEMBER branch above), only the free-text
    // `course` admission field - resolved the same way RosterFieldInputs.tsx
    // and the roster-import path already do.
    let allCourses: Course[] = [];
    const deptIdByName = new Map<string, string>();
    if (hodScope && hodDepartments.length > 0) {
      const coursesSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").get();
      allCourses = coursesSnap.docs.map((c) => ({ id: c.id, ...(c.data() as object) })) as Course[];
      for (const d of hodDepartments) if (d.name) deptIdByName.set(d.name, d.id);
    }
    const studentCatalogId = (data: Omit<StudentRecord, "id">) =>
      resolveCatalogId(allCourses, deptIdByName.get(data.department as string), data.course);

    const seenIds = new Set<string>();
    const students: (Omit<StudentRecord, "id"> & { id: string; accessLevel: "primary" | "secondary" })[] = [];
    for (const d of primarySnap.docs) {
      const data = d.data() as Omit<StudentRecord, "id">;
      // Own-department match: only actually "mine" if this year isn't claimed
      // by whoever manages this branch elsewhere (e.g. a shared first year
      // routed through a common department's sub-department instead).
      if (hodScope && hodDepartments.length > 0) {
        const dept = data.department as string;
        const ownsDirectly = hodScope.ownDepartmentNames.includes(dept) && departmentOwnsYearDirectly(hodDepartments, dept, data.year as number);
        if (!ownsDirectly) {
          const owner = resolveBranchYearOwner(hodDepartments, dept, data.year as number, studentCatalogId(data));
          if (!hodScope.ownDepartmentNames.includes(owner)) continue;
        }
      }
      seenIds.add(d.id);
      students.push({ id: d.id, ...data, accessLevel: "primary" });
    }
    // Sub-department students are "primary": a parent HOD runs the whole
    // department tree. Only genuinely cross-listed students - registered to an
    // unrelated department and merely pre-registered here - stay view-only.
    // Same split as the sections route.
    if (childDeptSnap) {
      for (const d of childDeptSnap.docs) {
        if (seenIds.has(d.id)) continue;
        const data = d.data() as Omit<StudentRecord, "id">;
        const deptName = data.department as string;
        // A direct sub-department (childDepartmentNames) is fully owned
        // regardless of year - only a MANAGED branch needs this check, since
        // that's the relationship that's year-scoped (only the years the
        // manager - this HOD, or one of their own children - actually teaches).
        if (hodScope!.managedDepartmentNames.includes(deptName) && hodDepartments.length > 0) {
          const owner = resolveBranchYearOwner(hodDepartments, deptName, data.year as number, studentCatalogId(data));
          if (!hodScope!.ownDepartmentNames.includes(owner) && !hodScope!.childDepartmentNames.includes(owner)) continue;
        }
        seenIds.add(d.id);
        students.push({ id: d.id, ...data, accessLevel: "primary" });
      }
    }
    if (secondarySnap) {
      for (const d of secondarySnap.docs) {
        if (seenIds.has(d.id)) continue;
        seenIds.add(d.id);
        students.push({ id: d.id, ...(d.data() as Omit<StudentRecord, "id">), accessLevel: "secondary" });
      }
    }
    students.sort(compareStudentsBySectionThenRoll);

    if (labBatchesOnly) {
      const department = searchParams.get("department") ?? "";
      const labels = students
        .filter((s) => s.department === department && s.section === sectionFilter && s.year === Number(yearFilter))
        .map((s) => (s.labBatch as string | undefined)?.trim())
        .filter((v): v is string => !!v);
      return NextResponse.json({ labBatches: [...new Set(labels)].sort() });
    }
    // `departmentCounts=1` (HOD Settings > Sub-Departments): the same students the list would show, as
    // [department, core department] groups with a count - no student record leaves the server.
    if (departmentCountsOnly) {
      const groups = new Map<string, { department: string; secondaryDepartment: string; count: number }>();
      for (const s of students) {
        const department = s.department ?? "";
        const secondaryDepartment = s.secondaryDepartment ?? "";
        const key = JSON.stringify([department, secondaryDepartment]);
        const group = groups.get(key);
        if (group) group.count += 1;
        else groups.set(key, { department, secondaryDepartment, count: 1 });
      }
      return NextResponse.json({ groups: [...groups.values()] });
    }
    // Lists carry only what the caller's role needs (see lib/students/listProjection.ts).
    return NextResponse.json({ students: (await project())(students) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Faculty (PANEL_MEMBER) can view their sections' rosters but cannot add
// students - that stays with HOD/Office/above.
//
// Two shapes of add are supported:
//  - Section-based: a `section` name + `year` resolve to an existing section;
//    the student is placed straight into it (department comes from the section).
//  - Unassigned: a `department` name (or `departmentId`) with no section; the
//    student is created under that department with `section: ""` (an "unassigned"
//    pool the College Office fills before sub-HODs section them). This is what
//    lets Office import/add a branch cohort before any sections exist.
export async function POST(request: Request) {
  const effects = new StudentPostWrite();
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    effects.listsChanged(session.collegeId); // cleared after the write, in the finally
    const body = (await readJsonBody(request)) as {
      name: string;
      section?: string;
      /** Names the section exactly; wins over `section` (a name, which several departments and courses can share). */
      sectionId?: string;
      year: number;
      status?: StudentStatus;
      department?: string;
      departmentId?: string;
      // Optional roster details - every field the Excel/CSV import collects,
      // read through normalizeRosterDetails so a manually-added student
      // carries exactly the same information, shaped the same way.
      [key: string]: unknown;
    };

    // The Regd. No is OPTIONAL: the Office often enrols students before Regd. Nos exist and sets them later
    // (students/[id] PATCH, same uniqueness rule). When given it is unique across all colleges - checked below once the
    // target is resolved. A student with none is identified by their Student Mobile No (unique within the college).
    if (!body.name?.trim() || !body.year) {
      return NextResponse.json({ error: "name and year are required" }, { status: 400 });
    }
    // Exiting is the lifecycle action's job (it records why and when): nobody is added already exited.
    if (body.status && body.status !== "REGULAR") {
      return NextResponse.json({ error: "A new student is added as Regular." }, { status: 400 });
    }
    const providedRoll = typeof body.rollNumber === "string" ? body.rollNumber.trim() : "";
    // Student Mobile No is REQUIRED: a real 10-digit number (stored in that form) that no other student - in this or any
    // other college - holds, claimed atomically just before the write below (lib/students/studentMobile.ts).
    const typedMobile = typeof body.mobileNo === "string" ? body.mobileNo.trim() : "";
    const mobileProblem = studentMobileProblem(typedMobile);
    if (mobileProblem) return NextResponse.json({ error: mobileProblem }, { status: 400 });
    const mobile10 = normalizeStudentMobile(typedMobile);
    // Optional: the password for the student's login, chosen by the office. When
    // given, the login is created right after the student. It is validated up
    // front (nothing is written for a bad one), handed to Firebase Auth only and
    // never stored: normalizeRosterDetails below keeps only roster fields.
    const loginPassword = typeof body.loginPassword === "string" && body.loginPassword !== "" ? body.loginPassword : null;
    if (body.loginPassword !== undefined && body.loginPassword !== null && body.loginPassword !== "" && typeof body.loginPassword !== "string") {
      return NextResponse.json({ error: "Invalid password" }, { status: 400 });
    }
    if (loginPassword !== null) {
      const passwordProblem = studentPasswordError(loginPassword);
      if (passwordProblem) return NextResponse.json({ error: passwordProblem }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const now = new Date();

    // Resolve the target department + section. `dept` is always the student's
    // owning department; `sectionName` is "" for an unassigned add. `courseId`
    // is the real reference StudentRecord.courseId needs (see its own
    // doc-comment) - a section name is only unique within one department's
    // one course, so a placed add always takes it from the section actually
    // resolved, never re-derived from the free-text `course` field.
    let dept = "";
    let sectionName = "";
    let courseId: string | undefined;
    // Populated only for an unassigned add (fetched once below) and reused
    // both to resolve `body.department` name/code-insensitively (matching
    // how the bulk importer already resolves department text -
    // resolveDepartmentByNameOrCode) and, right after, for the
    // freshman-landing remap.
    let allDepts: DepartmentWithId[] = [];
    // The college's departments, read once per add: every check below and the id stamp use this copy.
    let departmentsRead: Promise<DepartmentWithId[]> | null = null;
    const readDepartments = () => (departmentsRead ??= collegeRef.collection("departments").get()
      .then((snap) => snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentWithId[]));

    if (body.sectionId || body.section?.trim()) {
      const found = await sectionForNewStudent(collegeRef, {
        sectionId: body.sectionId, section: body.section, year: Number(body.year),
        department: body.department, departmentId: body.departmentId, course: body.course,
      });
      if ("error" in found) return NextResponse.json({ error: found.error }, { status: 400 });
      dept = found.section.department;
      sectionName = found.section.name;
      courseId = found.section.courseId;
    } else {
      // Unassigned add - resolve the department by id or name/code.
      allDepts = await readDepartments();
      if (body.departmentId) {
        const found = allDepts.find((d) => d.id === body.departmentId);
        if (!found) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 400 });
        dept = found.name;
      } else if (body.department?.trim()) {
        const resolvedName = resolveDepartmentByNameOrCode(allDepts, body.department);
        if (!resolvedName) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 400 });
        dept = resolvedName;
      } else {
        return NextResponse.json({ error: "Provide a section, or a department for an unassigned student" }, { status: 400 });
      }
    }

    // A "no own sections" shared-first-year parent (Department.
    // parentRunsOwnSections === false - e.g. VISHNU INSTITUTE OF TECHNOLOGY's
    // "BASIC SCIENCE") never itself houses a student - remap it to whichever
    // of its children actually manages the given Core Department before
    // anything else runs, so the HOD-scope check right below (and every
    // check after it) sees the real, correct landing department rather than
    // the parent's name. A no-op for every other department (see
    // resolveFreshmanLandingDepartment's own doc-comment).
    if (!sectionName && dept) {
      dept = resolveFreshmanLandingDepartment(allDepts, dept, typeof body.secondaryDepartment === "string" ? body.secondaryDepartment.trim() : undefined);
    }

    // An HOD/Sub-HOD may only add into a department they own or manage.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (dept && !canHodEditDepartment(scope, dept)) {
        return NextResponse.json({ error: "That department is not yours or one you manage" }, { status: 403 });
      }
    }

    // An unassigned add's year must be one this department is actually
    // assigned to teach for the chosen course - resolved through the same
    // per-course override (Department.courseScopes) the Add Student form's
    // own Year dropdown already applies via resolveCatalogId (shared with
    // RosterFieldInputs.tsx) - reading only the flat fallback here let the
    // server reject a year the client's own dropdown had just offered (or
    // vice versa, for a department whose per-course override is narrower
    // than its flat default). A student added straight into an existing
    // section instead already inherits a year that section itself was
    // validated against at creation (sections POST), so this only needs to
    // apply to the unassigned path.
    if (!sectionName && dept) {
      // Course is required for every unassigned add, not just when the
      // client's own Course dropdown happens to be filled - mirrors the
      // bulk importer's identical requirement (import-excel/route.ts) and
      // the ROSTER_FIELDS `required` flag the Add/Edit form (and the import
      // page's Fix Row dialog, which posts here too) already shows an
      // asterisk for. Checked unconditionally (not just once the department
      // doc is re-looked-up below) so it's never skippable.
      if (!(typeof body.course === "string" && body.course.trim())) {
        return NextResponse.json({ error: "Course is required." }, { status: 400 });
      }

      // 1st-year students at a college that runs a shared/common first year
      // must land under one of that structure's Basic Science (Freshman)
      // departments, never directly under a real branch - the branch they're
      // headed for belongs in Core Department (secondaryDepartment) instead,
      // set once and promoted out of after year 1. A college with no such
      // shared-first-year structure at all (freshmanNames empty) is left
      // unrestricted - see freshmanLandingDepartmentNames's own doc-comment
      // for why this is inferred from the department data rather than a
      // stored flag. Checked before anything else in this block so a
      // misconfigured real branch's own (possibly stale) assignedYears can
      // never mask this more specific rule.
      if (Number(body.year) === 1) {
        const freshmanNames = freshmanLandingDepartmentNames(allDepts);
        const isFreshmanLanding = freshmanNames.size > 0 && freshmanNames.has(dept);
        // A real branch that has opened its OWN Years Taught for year 1 (see
        // departmentClaimsYearItself's own doc-comment) no longer needs the
        // Freshman-department indirection - it's a normal landing department
        // now, same as any other year, with no Core Department to name.
        const ownsYear1Directly = !isFreshmanLanding && departmentClaimsYearItself(allDepts, dept, 1);
        if (freshmanNames.size > 0 && !isFreshmanLanding && !ownsYear1Directly) {
          return NextResponse.json(
            { error: `"${dept}" is a real branch - 1st Year students must be added under one of this college's Basic Science (Freshman) departments instead. Set "${dept}" as the Core Department.` },
            { status: 400 }
          );
        }
        // A student landed correctly under a Freshman department must still
        // say which real branch they're headed for - without Core Department,
        // they're stuck unpromotable and invisible to any branch's own HOD.
        const secondaryDeptForYear1 = typeof body.secondaryDepartment === "string" ? body.secondaryDepartment.trim() : "";
        if (isFreshmanLanding && !secondaryDeptForYear1) {
          return NextResponse.json(
            { error: "Core Department is required for 1st Year students - name the branch this student will be promoted into." },
            { status: 400 }
          );
        }
      }

      const deptDoc = allDepts.find((d) => d.name === dept);
      if (deptDoc) {
        const deptScopeDoc = deptDoc as unknown as {
          assignedYears?: number[]; secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope>;
          parentDepartmentId?: string; managedDepartments?: string[];
        };
        // Guaranteed non-empty by the check at the top of this block.
        const courseName = (body.course as string).trim();
        let catalogId: string | undefined;
        {
          const coursesSnap = await collegeRef.collection("courses").where("name", "==", courseName).get();
          const sameCourseNameDocs = coursesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as Course[];
          catalogId = resolveCatalogId(sameCourseNameDocs, deptDoc.id, courseName);
          // The department's OWN Course doc for this name (not just any
          // department's, which resolveCatalogId above is happy to fall back
          // to) - StudentRecord.courseId must always point at a course this
          // exact department offers, or a later same-named section under a
          // different course could still be picked up ambiguously. A true
          // sub-department (parentDepartmentId set - AIML/AIDS under AI,
          // ECE-VLSI under ECE, Cyber Security under CSE) never owns a Course
          // doc of its own though, same rule courseNamesForDepartment
          // (RosterFieldInputs.tsx) already applies for the Add/Edit form's
          // own Course dropdown - so its ONE specific parent's doc (not just
          // any department's) is checked next, keeping this just as
          // unambiguous as the direct match above.
          courseId = sameCourseNameDocs.find((c) => c.departmentId === deptDoc.id)?.id
            ?? (deptScopeDoc.parentDepartmentId
              ? sameCourseNameDocs.find((c) => c.departmentId === deptScopeDoc.parentDepartmentId)?.id
              : undefined);
          // A course name that doesn't resolve to a real Course doc THIS
          // department (or its parent) actually owns must reject, not just
          // silently save with no courseId - same check the bulk importer
          // already makes (import-excel/route.ts's identical resolveCourse
          // failure).
          if (!courseId) {
            return NextResponse.json({ error: `Course "${courseName}" is not offered by ${dept}` }, { status: 400 });
          }
          // Academic Year must fall within this specific course's own
          // configured duration (e.g. 1-4 for a B.Tech, 1-2 for an M.Tech) -
          // the same ceiling the Year dropdown itself already enforces
          // client-side (yearOptionsForCourse, RosterFieldInputs.tsx), now
          // backed up server-side too, mirroring the bulk importer's
          // identical check (import-excel/route.ts). Generic - reads
          // whatever durationYears this course was actually configured
          // with, never a hardcoded per-course-name table.
          const resolvedCourseDoc = sameCourseNameDocs.find((c) => c.id === courseId);
          const yearDurationError = validateYearForCourseDuration(Number(body.year), resolvedCourseDoc?.durationYears, courseName);
          if (yearDurationError) {
            return NextResponse.json({ error: yearDurationError }, { status: 400 });
          }
        }
        let assignedYears = resolveDepartmentCourseScope(deptScopeDoc, catalogId).assignedYears;
        // A sub-department an HOD created carries no assignedYears/courseScopes
        // of its own (Principal-only override, stripped from anything
        // HOD-created) - it inherits its parent's instead, same fallback
        // managerEffectiveYears (hodScope.ts) already uses for Sections/
        // Teaching Assignments/Timetable and the client's own Year dropdown
        // (RosterFieldInputs.tsx) - otherwise this check silently no-ops for a
        // sub-department (empty assignedYears skips the check below entirely)
        // instead of enforcing its real, inherited years.
        if (assignedYears.length === 0 && deptScopeDoc.parentDepartmentId) {
          const parent = allDepts.find((d) => d.id === deptScopeDoc.parentDepartmentId);
          if (parent) {
            assignedYears = resolveDepartmentCourseScope(parent as unknown as typeof deptScopeDoc, catalogId).assignedYears;
          }
        }
        // Empty = not configured, NOT unrestricted (lib/college/taughtYears.ts).
        if (!assignedYears.includes(Number(body.year))) {
          return NextResponse.json(
            {
              error: assignedYears.length === 0
                ? notConfiguredMessage(dept, body.year, courseName)
                : `"${dept}" is not assigned to teach Year ${body.year}`,
            },
            { status: 400 }
          );
        }

        // Secondary Department, when given, must actually be one this
        // department cross-lists to - not just any real, differently-named
        // department. Same rule the bulk importer's unassigned rows enforce
        // (college/students/import-excel) and for the same reason: without
        // it, a student can be saved cross-listed to a branch the department
        // never configured, which then surfaces as a bogus option wherever
        // Secondary Department values get read back (e.g. the Distribute
        // Unassigned dialog's branch picker).
        const secondaryDept = typeof body.secondaryDepartment === "string" ? body.secondaryDepartment.trim() : "";
        if (secondaryDept) {
          if (secondaryDept === dept) {
            return NextResponse.json({ error: "Core Department must differ from Department" }, { status: 400 });
          }
          // `secondaryDept` may itself be a sub-department of one of `dept`'s
          // configured branches (e.g. "ECE-VLSI" under "Electronics and
          // Communication Engineering") - the branch being configured is
          // enough, its own sub-departments don't need to be separately,
          // individually configured too (isConfiguredSecondaryDepartmentOrChild's
          // doc-comment).
          const secondaryDeptDoc = allDepts.find((d) => d.name.trim().toLowerCase() === secondaryDept.toLowerCase());
          let secondaryParentName: string | undefined;
          if (secondaryDeptDoc?.parentDepartmentId) {
            secondaryParentName = allDepts.find((d) => d.id === secondaryDeptDoc.parentDepartmentId)?.name;
          }
          // `dept`'s own sub-departments (if it's a parent) also count via
          // THEIR managedDepartments - same fold-in isConfiguredSecondary
          // Department does for the client's dropdown.
          const childDepts = allDepts.filter((d) => d.parentDepartmentId === deptDoc.id) as { managedDepartments?: string[] }[];
          if (!isConfiguredSecondaryDepartmentOrChild(deptScopeDoc, secondaryDept, secondaryParentName, childDepts)) {
            return NextResponse.json({ error: `"${dept}" does not cross-list to "${secondaryDept}"` }, { status: 400 });
          }
        }
      }
    }

    // A Regd. No is unique across the whole college, wherever the student
    // is (or isn't) placed - checked first, for placed and unassigned adds alike.
    // (Uniqueness across ALL colleges is claimed atomically just before the write below.)
    if (providedRoll) {
      const clash = await findRollNumberConflict(collegeRef.collection("students"), providedRoll);
      if (clash) {
        return NextResponse.json({ error: rollNumberTakenMessage(providedRoll, clash.name) }, { status: 409 });
      }
    }

    // De-dupe an unassigned add against an existing unassigned student who's
    // actually the same person - mirrors the bulk importer's own check
    // (import-excel/route.ts) so a row it rejected, then "fixed" here via the
    // import page's Fix Row dialog (which posts to this same endpoint)
    // without actually changing anything, is rejected the same way instead
    // of silently creating a real duplicate. A shared name alone never
    // counts (see isLikelySameUnassignedStudent's own doc-comment) - two
    // different students who happen to share a name, with nothing else in
    // common on file, can both be added.
    if (!sectionName && dept) {
      const roll = typeof body.rollNumber === "string" ? body.rollNumber.trim() : "";
      const yearNum = Number(body.year);
      if (roll) {
        const rollDupSnap = await collegeRef.collection("students")
          .where("department", "==", dept).where("year", "==", yearNum)
          .where("rollNumber", "==", roll).where("section", "==", "").limit(1).get();
        if (!rollDupSnap.empty) {
          return NextResponse.json(
            { error: `An unassigned student with this Regd. No already exists for ${dept} Year ${body.year}` },
            { status: 409 }
          );
        }
      } else {
        // Same real person can be represented with a given branch name in
        // either `department` or `secondaryDepartment`, depending on which
        // convention was used at the time (see import-excel's identical
        // by-both-fields indexing) - checked in both directions, against
        // both this row's own department and its Core Department.
        const secondaryDeptTrim = typeof body.secondaryDepartment === "string" ? body.secondaryDepartment.trim() : "";
        const lookupNames = Array.from(new Set([dept, ...(secondaryDeptTrim ? [secondaryDeptTrim] : [])]));
        const candidateSnaps = await Promise.all(
          lookupNames.flatMap((name) => [
            collegeRef.collection("students").where("department", "==", name).where("year", "==", yearNum).get(),
            collegeRef.collection("students").where("secondaryDepartment", "==", name).where("year", "==", yearNum).get(),
          ])
        );
        const nameLower = body.name.trim().toLowerCase();
        const seen = new Set<string>();
        for (const snap of candidateSnaps) {
          for (const doc of snap.docs) {
            if (seen.has(doc.id)) continue;
            seen.add(doc.id);
            const existing = doc.data() as Record<string, unknown> & { section?: string; name?: string };
            if (existing.section) continue; // only unassigned candidates count
            if (String(existing.name ?? "").trim().toLowerCase() !== nameLower) continue;
            if (isLikelySameUnassignedStudent(body, existing)) {
              return NextResponse.json(
                { error: `"${body.name.trim()}" already exists as an unassigned ${dept} Year ${body.year} student with matching details` },
                { status: 409 }
              );
            }
          }
        }
      }
    }

    const studentRef = collegeRef.collection("students").doc();
    const history = departmentHistoryEntry(
      db, session.collegeId, studentRef.id, dept, sectionName, Number(body.year), now
    );

    const batch = db.batch();
    const deptIndex = buildDepartmentIndex(await readDepartments());
    const newStudent = stampDepartmentIds({
      collegeId: session.collegeId,
      department: dept,
      section: sectionName,
      ...(courseId ? { courseId } : {}),
      year: Number(body.year),
      name: normalizePersonName(body.name), // Name-case standard
      status: "REGULAR",
      // Every roster detail the import collects, cleaned the same way its
      // buildStudentDoc cleans a parsed row - blanks omitted rather than
      // stored empty. rollNumber is defaulted after the spread so a body
      // without one still writes the "" the rest of the app expects.
      rollNumber: "",
      ...normalizeRosterDetails(body),
      // The 10-digit form of the Student Mobile No (what the uniqueness claim is on).
      mobileNo: mobile10,
      createdAt: now,
      updatedAt: now,
    }, deptIndex) as Record<string, unknown>;
    // Case-insensitive roll key - what the uniqueness check and the login
    // lookup read (see rollNumberUniqueness.ts). Only stamped when there IS a
    // roll: students are often created before the department assigns numbers.
    const newRollUpper = rollNumberUpperOf(newStudent.rollNumber);
    if (newRollUpper) newStudent.rollNumberUpper = newRollUpper;
    batch.set(studentRef, newStudent);
    batch.set(history.ref, history.data);

    // Student Mobile No and Regd. No (each unique across ALL colleges) are each claimed atomically just before the
    // student is written, and given back if anything after that fails.
    try {
      await reserveStudentMobile(db, session.collegeId, mobile10, studentRef.id);
    } catch (mobileErr) {
      if (isStudentMobileTaken(mobileErr)) return NextResponse.json({ error: mobileErr.userMessage }, { status: 409 });
      throw mobileErr;
    }
    let rollClaimCreated = false;
    if (providedRoll) {
      const claim = await claimStudentRoll(db, { roll: providedRoll, collegeId: session.collegeId, studentDocId: studentRef.id, name: normalizePersonName(body.name) }).catch(async (claimErr) => {
        await releaseStudentMobile(db, session.collegeId, mobile10, studentRef.id);
        throw claimErr;
      });
      if (!claim.ok) {
        await releaseStudentMobile(db, session.collegeId, mobile10, studentRef.id);
        return NextResponse.json(
          { error: claim.code === "TAKEN" ? rollTakenMessage(providedRoll, claim.holder) : "Regd. No must contain letters or digits" },
          { status: claim.code === "TAKEN" ? 409 : 400 }
        );
      }
      rollClaimCreated = claim.created;
    }
    try {
      await batch.commit();
    } catch (commitErr) {
      if (rollClaimCreated) {
        await releaseStudentRoll(db, providedRoll, session.collegeId, studentRef.id).catch((e) => console.error("[college/students POST] could not release roll claim", e));
      }
      await releaseStudentMobile(db, session.collegeId, mobile10, studentRef.id);
      throw commitErr;
    }

    // The login, when the office supplied a password. The student is already saved,
    // so a login problem is reported without undoing them - "create login" can retry.
    if (loginPassword !== null) {
      try {
        await provisionStudentLogin(
          db, await getAdminAuth(), session.collegeId, studentRef.id,
          { ...(newStudent as unknown as StudentRecord), id: studentRef.id } as StudentRecord, session.uid, loginPassword
        );
        return NextResponse.json({ id: studentRef.id, loginCreated: true }, { status: 201 });
      } catch (loginErr) {
        if (!(loginErr instanceof StudentLoginError)) console.error("[college/students POST] login creation failed", loginErr);
        return NextResponse.json(
          { id: studentRef.id, loginCreated: false, loginError: loginErr instanceof StudentLoginError ? loginErr.message : "The student was added but the login could not be created - use Create login to retry" },
          { status: 201 }
        );
      }
    }

    return NextResponse.json({ id: studentRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  } finally {
    await effects.run();
  }
}
