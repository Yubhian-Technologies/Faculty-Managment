export const dynamic = "force-dynamic";

import { createPersonWithLogin } from "@/lib/people/createPerson";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { expireDisplayNames } from "@/lib/faculty/displayNameDirectory";
import { standardizeNameFields } from "@/lib/names/personName";
import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isEmployeeIdReserved } from "@/lib/firestore/employeeIdKeys";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { OFFICE_FACULTY_MESSAGE, canAddOfficeOnly, isOfficeOwnedFaculty } from "@/lib/faculty/facultyGroup";
import { getAdminDb } from "@/lib/firebase/admin";
import { employeeIdTaken, employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { getHodDepartmentScope, getDepartmentTreeNames, canHodManageFacultyDepartment, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { LEGACY_TECHNICAL_DESIGNATIONS } from "@/lib/designations/config";
import { fetchFacultyDesignationCategories, resolveDesignation } from "@/lib/designations/validate";
import { categoryMismatchError } from "@/lib/designations/categoryMap";
import { resolveHonorific, fetchActiveHonorificNames } from "@/lib/honorifics/validate";
import { honorificForPhd } from "@/lib/faculty/phdHonorific";
import { experienceBreakdown, allPreviousExperienceEntries } from "@/lib/faculty/experienceCalc";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { normalizePreviousTeachingAssignments } from "@/lib/faculty/previousTeaching";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import { migrateFacultyDoc } from "@/lib/faculty/fieldRenames";
import { mobileNoFromBody } from "@/lib/faculty/mobileNo";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { compareFacultyForList } from "@/lib/faculty/sortFacultyForList";
import { toPickerFaculty } from "@/lib/faculty/projection";
import type { Designation, FacultyStatus, EmployeeCategory } from "@/types";
import {
  EMPLOYEE_CATEGORY_VALUES, EMPLOYEE_CATEGORY_ERROR_MESSAGE, SELECTABLE_FACULTY_STATUS_VALUES, FACULTY_STATUS_ERROR_MESSAGE,
  isFacultyAvailable, FACULTY_STATUS_DATE_FIELD, FACULTY_STATUS_DATE_LABELS,
} from "@/types";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { DEPARTMENT_NOT_FOUND, isKnownFacultyDepartment } from "@/lib/departments/knownDepartment";
import { mobileWarnings } from "@/lib/faculty/mobileDuplicate";
import { loadSeatsByHolder } from "@/lib/roles/seatLabels";
import { compareDefaultFacultyOrder } from "@/lib/faculty/listOrder";
import { stampFacultyOrderRanks } from "@/lib/faculty/facultyOrder";
import { whereIn, type QueryLike } from "@/lib/firestore/inQuery";
import { officeGroupSet } from "@/lib/faculty/officeOnly";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { searchParams } = new URL(request.url);
    const deptFilter = searchParams.get("department");
    const statusFilter = searchParams.get("status");
    // "Available for work" (ACTIVE or RETAINERSHIP) - used by every real
    // picker (Teaching Assignments, Sections' Faculty Incharge, Timetable,
    // etc.) instead of the old status=ACTIVE-only literal, so Retainership
    // faculty are offered everywhere Active ones are. Applied as a plain JS
    // filter on the already department/scope-narrowed result below, not a
    // second Firestore "in" clause - Firestore allows only one "in"/
    // "array-contains-any" per query, and department filtering below already
    // uses one (scope.ownDepartmentNames/relatedNames).
    const availableOnly = searchParams.get("availableOnly") === "true";
    // Opt-in for a plain HOD's own Faculty roster (see hod/faculty/page.tsx) -
    // a parent/managing HOD's sub-departments' faculty were showing up
    // unannounced in what reads as "my department's roster", confusing an
    // HOD who created someone under a different department into thinking it
    // landed in their own. Every other caller (Sections/Batches' Faculty
    // Incharge pickers, the Timetable grid, etc.) keeps the roll-up by not
    // passing this. A managed/"core" branch's faculty never appear here
    // regardless (see facultyManageableDepartmentNames below), so this only
    // ever narrows between "own department" and "own + true sub-departments".
    const ownOnly = searchParams.get("scope") === "own";
    // Opt-in, additive-only for Teaching Assignments' own faculty picker
    // (hod/teaching-assignments/page.tsx) - a SUB-department (e.g. "DS" under
    // "Artificial Intelligence") has its own HOD/Timetable Incharge, but the
    // main/parent department's own faculty roster wasn't offered when
    // staffing a subject from the sub-department's side. No other existing
    // caller passes this, so nothing else changes.
    const includeParent = searchParams.get("includeParent") === "true";

    const db = getAdminDb();
    const facultyColl = db.collection("colleges").doc(session.collegeId).collection("facultyMembers");
    const withStatus = (q: QueryLike): QueryLike =>
      statusFilter ? q.where("status", "==", statusFilter) : q;

    // The immediate parent department name(s) of `names` (deduplicated,
    // excluding anything already in `names`) - only ever consulted when
    // includeParent is set, above.
    async function parentDepartmentNames(names: string[]): Promise<string[]> {
      if (names.length === 0) return [];
      const deptsColl = db.collection("colleges").doc(session.collegeId).collection("departments");
      const ownSnaps = await Promise.all(names.map((n) => deptsColl.where("name", "==", n).limit(1).get()));
      const parentIds = new Set<string>();
      for (const snap of ownSnaps) {
        const parentId = (snap.docs[0]?.data() as { parentDepartmentId?: string } | undefined)?.parentDepartmentId;
        if (parentId) parentIds.add(parentId);
      }
      if (parentIds.size === 0) return [];
      const parentSnaps = await Promise.all(Array.from(parentIds).map((id) => deptsColl.doc(id).get()));
      return parentSnaps
        .map((d) => (d.data() as { name?: string } | undefined)?.name)
        .filter((n): n is string => !!n && !names.includes(n));
    }

    // An HOD's managed departments; rows outside them (a parent department's) are picker rows. Filled below.
    let hodManages: string[] = [];
    const seesFullRecord = (f: Record<string, unknown>): boolean => {
      if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") return f.userUid === session.uid;
      return session.role !== "HOD" || hodManages.includes(f.department as string);
    };

    let primaryQuery: QueryLike = facultyColl;
    // A parent department's HOD manages its sub-departments' faculty too, so
    // they are listed alongside their own - needed both to pick a sub-department
    // specialist when assigning a shared/parent-owned subject, and to administer
    // those faculty directly (see canHodEditDepartment in lib/departments/scope).
    let childDeptQuery: QueryLike | null = null;
    // See includeParent above - populated only for that opt-in case.
    let parentDeptQuery: QueryLike | null = null;

    // Deliberately does NOT cross into a feeder/fed department's own faculty
    // (e.g. Basic Science's faculty showing up under CSE, or vice versa) -
    // that used to be included view-only via secondaryDepartments, but a
    // department's faculty register only ever shows faculty who actually
    // belong to that department (or a sub-department/managed branch it fully
    // owns).
    if (session.role === "HOD") {
      // A `department` param means a caller already knows exactly which
      // department it needs (a picker - e.g. hod/timetable's Assign
      // Timetable Incharge dialog, or TeachingAssignmentsEditor staffing a
      // subject). Use the HOD's FULL scope there (activeOnly: false), not
      // just whichever department happens to be active in the Working-as
      // switcher - otherwise the picker silently comes back empty for a
      // department the HOD legitimately manages but isn't "working as" right
      // now. The ambient roster (no `department` param, e.g. hod/faculty)
      // keeps the Working-as narrowing so switching context actually
      // isolates that view, as intended.
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: !deptFilter });

      hodManages = facultyManageableDepartmentNames(scope);

      if (deptFilter) {
        // Scope strictly to the ONE department the caller asked about (its
        // own tree - itself plus a true parent/children, never a managed/
        // "core" branch or a sibling department) rather than this HOD's whole
        // multi-department scope - a multi-department HOD (or one staffing a
        // shared/managed course whose departmentId resolves outside their own
        // tree) previously got every department they head back regardless of
        // which one was actually asked for, leaking e.g. AIML faculty into a
        // CSE subject's picker. Every existing caller either already filters
        // client-side to this exact department (Assign Timetable Incharge) or
        // was relying on this endpoint to do it and wasn't (TeachingAssignmentsEditor) -
        // both get the correct, narrower result either way.
        const treeNames = canHodManageFacultyDepartment(scope, deptFilter)
          ? (await getDepartmentTreeNames(db, session.collegeId, deptFilter)).filter((n) => canHodManageFacultyDepartment(scope, n))
          : [];
        primaryQuery = treeNames.length > 0
          ? whereIn(primaryQuery, "department", treeNames)
          : primaryQuery.where("department", "==", "__none__");
      } else if (scope.ownDepartmentNames.length > 0) {
        primaryQuery = whereIn(primaryQuery, "department", scope.ownDepartmentNames);

        // Sub-departments only (facultyManageableDepartmentNames) - a managed/
        // "core" branch's own faculty roster is never this HOD's, sub-HOD or
        // main HOD alike (see its own doc-comment in lib/departments/scope.ts),
        // so `excludeManaged` has nothing left to do here; kept as a no-op for
        // any existing caller still passing it. Skipped entirely for the
        // own-only roster (see ownOnly above). Only relevant for this ambient
        // (no deptFilter) roster - a deptFilter caller already got its own
        // tree, children included, above.
        const ownedNames = ownOnly
          ? []
          : facultyManageableDepartmentNames(scope).filter((n) => !scope.ownDepartmentNames.includes(n));
        if (ownedNames.length > 0) {
          childDeptQuery = withStatus(whereIn(facultyColl, "department", ownedNames));
        }

        if (includeParent) {
          const parentNames = (await parentDepartmentNames(scope.ownDepartmentNames))
            .filter((n) => !ownedNames.includes(n));
          if (parentNames.length > 0) {
            parentDeptQuery = withStatus(whereIn(facultyColl, "department", parentNames));
          }
        }
      } else {
        // An HOD with no department on file must see nothing - not the whole
        // college, which is what leaving the query unfiltered would return.
        primaryQuery = primaryQuery.where("department", "==", "__none__");
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      // A Timetable Incharge (see TimetableIncharge in src/types/core.ts) -
      // whether teaching faculty or supporting staff - fetching their
      // delegated department's own faculty roster to assign subjects to.
      // Restricted to their OWN department only, never an arbitrary one -
      // this role list previously had no access to this route at all. No
      // `department` param (e.g. TimetableGridEditor's own unfiltered "which
      // faculty count as mine" check) defaults to their own department
      // rather than 400ing - an explicit DIFFERENT department is still
      // rejected below.
      const callerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      const callerDepartment = (callerSnap.data() as { department?: string } | undefined)?.department;
      if (!callerDepartment || (deptFilter && callerDepartment !== deptFilter)) {
        return NextResponse.json({ error: "You can only view your own department's faculty" }, { status: 403 });
      }
      if (includeParent) {
        const parentNames = await parentDepartmentNames([callerDepartment]);
        primaryQuery = parentNames.length > 0
          ? whereIn(primaryQuery, "department", [callerDepartment, ...parentNames])
          : primaryQuery.where("department", "==", callerDepartment);
      } else {
        primaryQuery = primaryQuery.where("department", "==", callerDepartment);
      }
    } else if (deptFilter) {
      // Office/Principal/VP picking faculty for a specific department (e.g.
      // a section's Faculty Incharge) also see faculty registered under that
      // department's parent or sub-departments - a sub-department's own
      // faculty pool is often thin, and the main HOD's faculty may teach
      // there too.
      const relatedNames = await getDepartmentTreeNames(db, session.collegeId, deptFilter);
      primaryQuery = relatedNames.length > 1
        ? primaryQuery.where("department", "in", relatedNames)
        : primaryQuery.where("department", "==", deptFilter);
    }

    primaryQuery = withStatus(primaryQuery);

    // Optional lookup of one person's own faculty record by login uid,
    // independent of which department it is filed under (an HOD seat and a
    // faculty record's department are separate things - a person can head
    // departments other than the one they teach in). Only ever ADDS an
    // equality filter on top of the role scoping above, so it can narrow a
    // result but never widen what any role may see.
    const userUidFilter = searchParams.get("userUid");
    if (userUidFilter) {
      primaryQuery = primaryQuery.where("userUid", "==", userUidFilter);
      if (childDeptQuery) childDeptQuery = childDeptQuery.where("userUid", "==", userUidFilter);
      if (parentDeptQuery) parentDeptQuery = parentDeptQuery.where("userUid", "==", userUidFilter);
    }

    const [primarySnap, childDeptSnap, parentDeptSnap] = await Promise.all([
      primaryQuery.get(),
      childDeptQuery ? childDeptQuery.get() : Promise.resolve(null),
      parentDeptQuery ? parentDeptQuery.get() : Promise.resolve(null),
    ]);

    // The three queries are not guaranteed disjoint - an HOD who heads both a
    // parent and one of its own children has that child's name in BOTH
    // ownDepartmentNames and childDepartmentNames (see scope.ts), so the same
    // record comes back from more than one of them. Without this, the caller
    // gets the same person twice and every list keyed on the record id (the
    // Faculty Register, every faculty picker) renders duplicate React keys.
    // `api/college/sections` keeps the same `seen` set for the same reason.
    const seenFacultyIds = new Set<string>();
    const faculty: { id: string; accessLevel: "primary"; [key: string]: unknown }[] = [];
    const addFaculty = (d: FirebaseFirestore.QueryDocumentSnapshot) => {
      if (seenFacultyIds.has(d.id)) return;
      seenFacultyIds.add(d.id);
      faculty.push({ id: d.id, ...migrateFacultyDoc(d.data()), accessLevel: "primary" });
    };
    for (const d of primarySnap.docs) addFaculty(d);
    if (childDeptSnap) {
      // "primary": for an HOD this query holds their own sub-departments'
      // faculty, which they fully manage (canHodEditDepartment), so the UI
      // must not mark them view-only.
      for (const d of childDeptSnap.docs) addFaculty(d);
    }
    if (parentDeptSnap) {
      for (const d of parentDeptSnap.docs) addFaculty(d);
    }
    // Technical designations belong to Supporting Staff now (see
    // LEGACY_TECHNICAL_DESIGNATIONS) - excluded here rather than at query time
    // (Firestore only allows one inequality filter per query, already spent on
    // department/status) so the Faculty Register stays teaching-only even for
    // any pre-migration record still sitting in facultyMembers.
    let teachingOnly = faculty.filter((f) => !LEGACY_TECHNICAL_DESIGNATIONS.includes(f.designation as string));
    if (availableOnly) teachingOnly = teachingOnly.filter((f) => isFacultyAvailable(f.status as string));
    // Faculty - College / Admin are the College Office's alone (lib/faculty/officeOnly.ts officeGroupSet). Kept for the
    // Office, for a lookup of one person by login, and for callers that must count everyone (budget headcounts, the
    // "not on the roster" list: `includeOfficeGroups`).
    if (session.role !== "COLLEGE_OFFICE" && session.role !== "SUPER_ADMIN" && !userUidFilter && searchParams.get("includeOfficeGroups") !== "true") {
      const office = await officeGroupSet(db, session.collegeId);
      teachingOnly = teachingOnly.filter((f) => !office.facultyIds.has(f.id));
    }

    // Department's HOD first, then the rest by Date of Joining (seniority) -
    // an HOD viewing their own roster is always this session; anyone else
    // (Office/Principal/VP/pickers) asking about one specific department
    // needs that department's own hodUid looked up.
    let hodUid: string | undefined = session.role === "HOD" ? session.uid : undefined;
    if (!hodUid && deptFilter) {
      const deptSnap = await db
        .collection("colleges").doc(session.collegeId).collection("departments")
        .where("name", "==", deptFilter).limit(1).get();
      hodUid = (deptSnap.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
    }
    // The HOD's own arrangement of a department (Arrange order): stamps `orderRank`, which both sorts below
    // and the pages' own default sort put first. Skipped for a lookup of one person by login uid.
    if (!userUidFilter) await stampFacultyOrderRanks(db, session.collegeId, teachingOnly);

    // Opt-in (`?withSeats=1`, the Faculty Register lists only): the seats each person holds, as short phrases
    // ("HOD of CSE") and as role codes, so a Principal / HOD can see who holds a position without opening the seat register
    // and the list can put the HOD and the Principal first. Additive and display-only; the pickers that reuse this route
    // skip the extra read (and keep their order: the department's HOD first, then earliest joining).
    if (searchParams.get("withSeats") === "1") {
      try {
        const seats = await loadSeatsByHolder(getAdminDb(), session.collegeId);
        for (const f of teachingOnly) {
          const uid = typeof f.userUid === "string" ? f.userUid : "";
          const held = uid ? seats.get(uid) : undefined;
          if (held?.phrases.length) f.seatLabels = held.phrases;
          const codes = held ? [...held.roles] : [];
          // the department's own HOD (looked up above) counts as the HOD even if no seat row names them
          if (hodUid && uid === hodUid && !codes.includes("HOD")) codes.push("HOD");
          if (codes.length) f.seatRoleCodes = codes;
        }
      } catch (err) {
        console.error("[college/faculty GET] seat labels", err);
      }
      // HOD, then Principal, then internal experience (highest first) - lib/faculty/listOrder.ts
      teachingOnly.sort(compareDefaultFacultyOrder);
    } else {
      teachingOnly.sort(compareFacultyForList(hodUid));
    }

    // Full records only for the people who manage them: the office tier, and an HOD for their own departments. Everyone
    // else gets what a name picker shows (lib/faculty/projection.ts) - except their own record.
    const rows = teachingOnly.map((f) => (seesFullRecord(f) ? f : toPickerFaculty(f)));
    return NextResponse.json({ faculty: rows });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (isEmployeeIdReserved(err)) {
      return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: err.heldBy }) }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[college/faculty GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");

    const body = (await readJsonBody(request)) as {
      employeeId: string;
      apaarFacultyId?: string;
      email?: string;
      collegeEmail: string;
      password: string;
      mobileNo?: string;
      phone?: string; // legacy alias of mobileNo, accepted for one release (see mobileNoFromBody)
      additionalPhoneNumbers?: { label?: string; number: string }[];
      designation: Designation;
      employeeCategory: EmployeeCategory;
      highestQualification: string;
      specialization?: string;
      joiningDate: string;
      aicteFacultyId?: string;
      department?: string;
      status?: FacultyStatus;
      resignedDate?: string;
      retiredDate?: string;
      retainershipDate?: string;
      academicProfile?: Record<string, unknown>;
      technicalProfile?: Record<string, unknown>;
      previousTeachingAssignments?: unknown;
      profilePhotoUrl?: string;
      honorific?: string;
      /** Add Faculty > Employment Group College > "Office-Only": a Regular faculty member who works in the office. */
      officeOnly?: boolean;
    } & PersonalDetailsInput;

    const {
      employeeId,
      collegeEmail,
      password,
      designation,
      employeeCategory,
      highestQualification,
      joiningDate,
      profilePhotoUrl,
    } = body;

    if (!employeeId || !collegeEmail || !password || !designation || !highestQualification || !joiningDate) {
      return NextResponse.json({ error: "Fill in all required fields." }, { status: 400 });
    }
    // Only the EMPLOYEE_CATEGORY_VALUES keys are accepted anywhere Employee
    // Category is set - enforced here, not just in the Add Faculty dropdown.
    if (!EMPLOYEE_CATEGORY_VALUES.includes(employeeCategory)) {
      return NextResponse.json({ error: EMPLOYEE_CATEGORY_ERROR_MESSAGE }, { status: 400 });
    }
    // Office-Only from the start: Employee Category Regular + the Office-Only mark (same as College Office > Faculty >
    // Office-Only Faculty writes). Only the people who may mark one; a new record holds no academic work yet.
    const addOfficeOnly = body.officeOnly === true;
    if (addOfficeOnly && !canAddOfficeOnly(session.role)) {
      return NextResponse.json({ error: "Only the College Office, Principal or Vice Principal can add Office-Only faculty." }, { status: 403 });
    }
    if (addOfficeOnly && employeeCategory !== "REGULAR") {
      return NextResponse.json({ error: "Office-Only faculty are Regular faculty. Choose Employee Category Regular." }, { status: 400 });
    }
    if (session.role === "COLLEGE_OFFICE" && !isOfficeOwnedFaculty({ employeeCategory, ...(addOfficeOnly ? { officeOnly: { reason: "Office-Only" } } : {}) })) {
      return NextResponse.json({ error: OFFICE_FACULTY_MESSAGE }, { status: 403 });
    }
    // Status is selectable on the Add Faculty wizard (defaults to ACTIVE when
    // not sent, e.g. any external caller) - INTERVIEW_DONE is deliberately
    // excluded, that's system-managed only (see SELECTABLE_FACULTY_STATUS_VALUES).
    const status: FacultyStatus = body.status ?? "ACTIVE";
    if (!(SELECTABLE_FACULTY_STATUS_VALUES as string[]).includes(status)) {
      return NextResponse.json({ error: FACULTY_STATUS_ERROR_MESSAGE }, { status: 400 });
    }
    // Resigned/Retired/Retainership each need their own date on record (which
    // field depends on the status just picked - see FACULTY_STATUS_DATE_FIELD's
    // own doc-comment in types/core.ts).
    const statusDateField = FACULTY_STATUS_DATE_FIELD[status];
    if (statusDateField && !body[statusDateField]?.trim()) {
      return NextResponse.json({ error: `${FACULTY_STATUS_DATE_LABELS[statusDateField]} is required` }, { status: 400 });
    }
    // Previous Teaching Assignments (free text) - validated before anything is created, so a bad row cannot leave a half-made login.
    const previousTeachingResult = body.previousTeachingAssignments === undefined
      ? { ok: true as const, value: [] }
      : normalizePreviousTeachingAssignments(body.previousTeachingAssignments, () => crypto.randomUUID(), new Set());
    if (!previousTeachingResult.ok) return NextResponse.json({ error: previousTeachingResult.error }, { status: 400 });
    const previousTeaching = previousTeachingResult.value;

    const degreeErr = degreeTypeError(body.academicProfile);
    if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
    // Matches the mandatory field set the bulk-import template and Add
    // Faculty wizard's Personal Details step now both enforce. Name (as per
    // PAN) is deliberately NOT required here - Full Name (as per SSC)
    // (legalName) is the faculty member's only identity/display name; Name (as
    // per PAN) (nameAsPerPan) is optional statutory detail, independent of it.
    standardizeNameFields(body); // Name-case standard: upper-case name, title in its own field
    if (!mobileNoFromBody(body) || !body.legalName || !body.gender || !body.dateOfBirth || !body.aadharNo || !body.panNo || !body.ratificationStatus) {
      return NextResponse.json({ error: "Missing required personal details - Mobile No, Full Name (as per SSC), Gender, Date of Birth, Aadhar No, PAN No, and Ratification Status are all required" }, { status: 400 });
    }
    // The name used everywhere this record is displayed/copied from (login
    // account, teaching assignments, sections, etc.) - Full Name (as per SSC)
    // is the only identity/display name (required above), honorific-prefixed
    // via facultyDisplayName() same as every other display of this record.
    // Safe to read the raw body.honorific here (not yet validated against
    // the catalog) - every use of finalName below happens after the
    // honorific-validation block further down, which already returns 400
    // before reaching any of them if it's invalid.
    // (re-worked below once the honorific is resolved - a Ph.D with none given gets the college's "Dr")
    let finalName = facultyDisplayName({ legalName: body.legalName, honorific: body.honorific });
    // Uploaded before the record exists (under a temp id), so we can only check
    // it came from our own upload endpoint, not that it names this specific id.
    if (profilePhotoUrl !== undefined && !profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/")) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;

    // Held to this college's own admin-curated Designation Catalog (category
    // FACULTY), same as the bulk-import route - previously only the Add
    // Faculty dropdown restricted this, so a direct/malformed request could
    // write any string. matchOption normalizes case/punctuation, but only a
    // catalog entry is accepted.
    const designationResult = await resolveDesignation(db, collegeId, "FACULTY", designation);
    if ("error" in designationResult) {
      return NextResponse.json({ error: designationResult.error }, { status: 400 });
    }
    const resolvedDesignation = designationResult.name;
    // A designation set for some Employee Categories only (Settings > Designations) - checked for NEW faculty only.
    const categoryError = categoryMismatchError(resolvedDesignation, (await fetchFacultyDesignationCategories(db, collegeId)).get(resolvedDesignation), employeeCategory);
    if (categoryError) return NextResponse.json({ error: categoryError }, { status: 400 });

    // Honorific is optional - only validated against the catalog
    // (colleges/{id}/honorifics) when one was actually given.
    let resolvedHonorific: string | undefined;
    if (body.honorific?.trim()) {
      const honorificResult = await resolveHonorific(db, collegeId, body.honorific);
      if ("error" in honorificResult) {
        return NextResponse.json({ error: honorificResult.error }, { status: 400 });
      }
      resolvedHonorific = honorificResult.name;
    }
    // Ph.D with no honorific given -> the college's own "Dr" entry (lib/faculty/phdHonorific.ts); an honorific the caller gave is kept.
    if (!resolvedHonorific && !body.honorific?.trim()) {
      const dr = honorificForPhd({ isPhd: normalizeHighestQualification(highestQualification) === "Ph.D", honorific: undefined }, await fetchActiveHonorificNames(db, collegeId));
      if (dr) {
        resolvedHonorific = dr;
        finalName = facultyDisplayName({ legalName: body.legalName, honorific: dr });
      }
    }

    // Resolve the owning department. A parent HOD may add faculty straight into
    // one of their sub-departments by naming it; anything else falls back to
    // their own department. A sub-HOD has no children, so they always land on
    // their own either way.
    let department = body.department ?? "";
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      const requested = body.department?.trim();
      if (requested && !canHodManageFacultyDepartment(scope, requested)) {
        return NextResponse.json(
          { error: "This department is not yours or one of your sub-departments." },
          { status: 403 },
        );
      }
      if (!requested && scope.ownDepartmentNames.length > 1) {
        return NextResponse.json(
          { error: "You manage more than one department - specify which department this faculty member belongs to" },
          { status: 400 },
        );
      }
      department = requested || scope.ownDepartmentNames[0] || "";
    } else if (!department) {
      const hodSnap = await db
        .collection("colleges")
        .doc(collegeId)
        .collection("users")
        .doc(session.uid)
        .get();
      department = (hodSnap.data() as { department?: string } | undefined)?.department ?? department;
    }

    // A faculty member with no department belongs to no roster: every list in
    // the app queries facultyMembers by `department`, so a blank one makes the
    // person invisible everywhere at once - on their own department's Faculty
    // page, in substitute and Faculty Incharge pickers, in exports. It used to
    // be accepted silently, and the people it happened to were HODs added by a
    // Principal or College Admin, whose own login carries no department for the
    // fallback above to borrow.
    if (!department.trim()) {
      return NextResponse.json(
        { error: "A department is required - a faculty member with none appears on no roster" },
        { status: 400 },
      );
    }

    // One employee-ID rule for faculty and staff (lib/firestore/employeeIds.ts):
    // unique across every college among faculty - the public faculty-profile link
    // is keyed on employeeId alone (see /api/public/faculty-public), so a
    // collision between colleges would let one person's link resolve to a
    // different person's profile - and not shared with any supporting-staff
    // member of this college either.
    const idCheck = await employeeIdTaken(db, collegeId, employeeId);
    if (idCheck.taken) {
      return NextResponse.json({ error: employeeIdTakenMessage(idCheck) }, { status: 409 });
    }

    // College email is the login username (the personal email is optional, contact-only). The login, the record and the
    // Employee ID claim are one unit - the same path as the import (lib/people/createPerson.ts).
    const departmentIndex = await loadDepartmentIndex(db, collegeId);
    if (body.department?.trim() && !isKnownFacultyDepartment(departmentIndex, department)) {
      return NextResponse.json({ error: DEPARTMENT_NOT_FOUND }, { status: 400 });
    }

    const now = new Date();
    const docRef = db.collection("colleges").doc(collegeId).collection("facultyMembers").doc();
    const created = await createPersonWithLogin(db, departmentIndex, {
      collegeId,
      collection: "facultyMembers",
      ref: docRef,
      employeeId,
      login: {
        email: collegeEmail,
        password,
        name: finalName,
        role: "PANEL_MEMBER",
        profile: { department, ...(profilePhotoUrl ? { profilePhotoUrl } : {}) },
      },
      record: {
        collegeId,
        department,
        employeeId,
        ...(body.apaarFacultyId ? { apaarFacultyId: body.apaarFacultyId } : {}),
        // Name (as per PAN) is written by buildPersonalDetailsUpdate below
        // (nameAsPerPan), only when given. "The" display name is legalName - see
        // finalName above and facultyDisplayName() (src/lib/faculty/facultyDisplayName.ts).
        collegeEmail,
        ...(body.email ? { email: body.email } : {}),
        mobileNo: mobileNoFromBody(body) ?? "",
        // Firestore has no ignoreUndefinedProperties, so a wholly-empty list
        // (or one with only blank rows) is left out entirely rather than
        // written as [] - see the mobileNo/apaarFacultyId pattern above.
        ...((() => {
          const numbers = (body.additionalPhoneNumbers ?? [])
            .map((p) => ({ ...(p.label?.trim() ? { label: p.label.trim() } : {}), number: p.number?.trim() ?? "" }))
            .filter((p) => p.number);
          return numbers.length > 0 ? { additionalPhoneNumbers: numbers } : {};
        })()),
        ...(resolvedHonorific ? { honorific: resolvedHonorific } : {}),
        designation: resolvedDesignation,
        employeeCategory,
        ...(addOfficeOnly ? (() => {
          const at = new Date();
          const byName = session.email ?? session.role;
          const reason = "Added as Office-Only Faculty";
          return {
            officeOnly: { at, byUid: session.uid, byName, reason },
            officeOnlyHistory: [{ at, byUid: session.uid, byName, action: "MARKED", reason }],
          };
        })() : {}),
        highestQualification: normalizeHighestQualification(highestQualification),
        specialization: body.specialization ?? "",
        // Total Years of Experience (Internal since Date of Joining + External
        // from the Academic/Industry/Research Experience entries) - computed
        // here server-side rather than trusted from the client, same as PATCH
        // /api/college/faculty/[id], so it can't drift from what Faculty
        // Details/the Faculty List compute live from the same two inputs.
        totalYearsOfExperience: experienceBreakdown(
          allPreviousExperienceEntries(body.academicProfile as Parameters<typeof allPreviousExperienceEntries>[0]),
          new Date(joiningDate)
        ).total,
        joiningDate: new Date(joiningDate),
        ...(body.aicteFacultyId?.trim() ? { aicteFacultyId: body.aicteFacultyId.trim() } : {}),
        status,
        ...(body.resignedDate?.trim() ? { resignedDate: new Date(body.resignedDate) } : {}),
        ...(body.retiredDate?.trim() ? { retiredDate: new Date(body.retiredDate) } : {}),
        ...(body.retainershipDate?.trim() ? { retainershipDate: new Date(body.retainershipDate) } : {}),
        ...(body.academicProfile ? { academicProfile: normalizeAcademicProfile(body.academicProfile) } : {}),
        ...(body.technicalProfile ? { technicalProfile: body.technicalProfile } : {}),
        ...(previousTeaching.length > 0 ? { previousTeachingAssignments: previousTeaching } : {}),
        ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
        ...buildPersonalDetailsUpdate(body),
        createdAt: now,
        updatedAt: now,
      },
    });
    // The record exists now: the cached list of display names is out of date.
    expireDisplayNames(collegeId);
    const actor = await actorOf(db, collegeId, session.uid);
    await writeAuditLog(db, collegeId, {
      action: "FACULTY_CREATED", performedBy: session.uid, performedByName: actor.name,
      targetId: created.id, details: { name: finalName, employeeId, department },
    });

    const warnings = await mobileWarnings(db, collegeId, mobileNoFromBody(body), docRef.id);
    return NextResponse.json({ ...created, ...(warnings.length > 0 ? { warnings } : {}) }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (isEmployeeIdReserved(err)) {
      return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: err.heldBy }) }, { status: 409 });
    }
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      err.code === "auth/email-already-exists"
    ) {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[college/faculty POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
