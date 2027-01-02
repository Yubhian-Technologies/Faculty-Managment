export const dynamic = "force-dynamic";

import { whereIn, type QueryLike } from "@/lib/firestore/inQuery";
import { createPersonWithLogin } from "@/lib/people/createPerson";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { formatNameWithTitle } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isEmployeeIdReserved } from "@/lib/firestore/employeeIdKeys";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { employeeIdTaken, employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { getHodDepartmentScope, canHodManageFacultyDepartment, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { canRoleViewStaff, canRoleCreateSupportingStaff, defaultStaffGroup, supportingStaffCategoryLabel } from "@/lib/supportingStaff/roleCategory";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { hasSupportingStaffSplit } from "@/lib/designations/config";
import { fetchDesignationCategories, resolveDesignation } from "@/lib/designations/validate";
import { categoryMismatchError } from "@/lib/designations/categoryMap";
import { normalizeSupportingStaffProfile } from "@/lib/faculty/academicProfileCompat";
import { migrateSupportingStaffDoc } from "@/lib/faculty/fieldRenames";
import { experienceBreakdown } from "@/lib/faculty/experienceCalc";
import { parseNewStaff, type NewStaffBody } from "@/lib/supportingStaff/newStaffSchema";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffOrderRef, stampStaffOrderRanks } from "@/lib/supportingStaff/staffOrder";
import { isStaffMobileTaken } from "@/lib/supportingStaff/staffMobile";
import { staffLoginEmailFor } from "@/lib/supportingStaff/staffLoginIdentity";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS, ROLE_LABELS, STAFF_GROUP_LABELS } from "@/types";
import type {
  SupportingStaffDesignation, FacultyStatus, CollegeType,
} from "@/types";

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("SUPER_ADMIN", "COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "LIBRARY");
    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get("status");
    const categoryFilter = session.role === "LIBRARY" ? "NON_TECHNICAL" : searchParams.get("staffCategory");
    // Opt-in for a plain HOD's own Supporting Staff roster - mirrors
    // scope=own on college/faculty/route.ts. Without it, a parent/managing
    // HOD's sub-departments'/managed branches' staff roll up alongside their
    // own, which reads as "another department's staff leaking into mine".
    const ownOnly = searchParams.get("scope") === "own";
    // A specific department (e.g. hod/timetable's Assign Timetable Incharge
    // dialog, picking Technical staff for one exact course-year's
    // department) - see the matching `department` handling in
    // college/faculty/route.ts for why this needs the HOD's FULL scope
    // rather than whichever department is active in the Working-as switcher.
    const deptFilter = searchParams.get("department");

    const db = getAdminDb();
    const staffColl = db.collection("colleges").doc(session.collegeId).collection("supportingStaff");

    let query: QueryLike = staffColl;

    if (categoryFilter) query = query.where("staffCategory", "==", categoryFilter);
    if (statusFilter) query = query.where("status", "==", statusFilter);

    // HOD only sees Department-group staff within their own department (plus any
    // sub-departments/managed branches they own, unless ownOnly) - mirrors
    // the scoping src/app/api/college/faculty/route.ts applies for HOD's
    // Faculty view.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: !deptFilter });
      // A department's supporting staff belong to that department only: the ambient list is its own + true
      // sub-departments, never the branches a sub-department merely MANAGES (shared first year). An explicit
      // `department` (e.g. the Timetable Incharge picker for one course-year) may still name a managed branch.
      const ownedNames = ownOnly
        ? scope.ownDepartmentNames
        : deptFilter
          ? [...scope.ownDepartmentNames, ...scope.childDepartmentNames, ...scope.managedDepartmentNames]
          : facultyManageableDepartmentNames(scope);
      if (deptFilter) {
        if (!ownedNames.includes(deptFilter)) {
          return NextResponse.json({ error: "That department isn't yours to manage" }, { status: 403 });
        }
        query = query.where("department", "==", deptFilter);
      } else if (ownedNames.length > 0) {
        query = whereIn(query, "department", ownedNames);
      } else {
        // An HOD with no department on file sees nobody - an unfiltered query would be the whole college.
        return NextResponse.json({ staff: [], noDepartment: true });
      }
    }

    // Library only ever sees its own unit's staff - a single fixed name,
    // never a client-supplied one, mirroring HOD's own-department scoping
    // above but with no dynamic scope lookup needed (Library is one unit).
    // ?unit=library: the Library screens, also opened by a College Admin (who reads as the Principal). Narrows only.
    if (session.role === "LIBRARY" || (session.role !== "HOD" && searchParams.get("unit") === "library")) {
      query = query.where("department", "==", unitLabelForHeadRole("LIBRARY"));
    }

    const snap = await query.get();
    const staff = snap.docs
      .map((d) => ({ id: d.id, ...migrateSupportingStaffDoc(d.data()) }))
      // By Staff Group: the HOD has Department staff; the College Office sees every group (it edits College and Admin only).
      .filter((s) => canRoleViewStaff(session.role, s as { staffGroup?: string; staffCategory?: string }))
      .sort((a, b) => {
        const s = a as { legalName?: string; nameAsPerPan?: string };
        const t = b as { legalName?: string; nameAsPerPan?: string };
        return supportingStaffDisplayName(s).localeCompare(supportingStaffDisplayName(t));
      });

    // Arrange Order: `orderRank` on the people of an arranged department; the Supporting Staff page sorts by it.
    try {
      const saved = await staffOrderRef(db, session.collegeId).get();
      stampStaffOrderRanks(staff, saved.data()?.departments as Record<string, string[]> | undefined);
    } catch (err) {
      console.error("[supporting-staff GET] order", err);
    }

    return NextResponse.json({ staff });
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
    console.error("[college/supporting-staff GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "LIBRARY");

    const parsed = parseNewStaff(await readJsonBody(request));
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const body = parsed.data as NewStaffBody & PersonalDetailsInput;

    const {
      employeeId, collegeEmail, password, staffCategory, designation, highestQualification,
      joiningDate, profilePhotoUrl,
    } = body;

    const staffGroup = body.staffGroup ?? defaultStaffGroup(session.role);
    if (!canRoleCreateSupportingStaff(session.role, staffCategory, staffGroup)) {
      return NextResponse.json(
        { error: `${(ROLE_LABELS as Record<string, string>)[session.role] ?? session.role} cannot add ${STAFF_GROUP_LABELS[staffGroup]} ${supportingStaffCategoryLabel(staffCategory)}.` },
        { status: 403 }
      );
    }
    if (profilePhotoUrl !== undefined && !profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/")) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    // The name used everywhere this record is displayed/copied from (login
    // account, lists, timetable in-charge pickers, leave rosters) - Full Name
    // (as per SSC) is the primary identity name, so it takes precedence; Name
    // (as per PAN) is only a fallback for the rare case legalName is blank.
    // Mirrors Faculty's own `finalName` (src/app/api/college/faculty/route.ts).
    body.legalName = formatNameWithTitle(body.legalName); // Name-case standard (staff have no title field: it stays in front of the name)
    const finalName = body.legalName || formatNameWithTitle(body.nameAsPerPan) || "";

    const db = getAdminDb();
    const collegeId = session.collegeId;

    // Held to this college's own admin-curated Designation Catalog for this
    // staffCategory, same check the bulk-import route runs - previously only
    // the Add Staff dropdown restricted this.
    // Department is optional for Non-Technical (many of those roles - Librarian,
    // Accountant, centrally-hired staff - aren't owned by any single department),
    // but required and HOD-scope-validated for Technical, same as Faculty's POST.
    let department = body.department?.trim() ?? "";
    if (session.role === "HOD") {
      // Some college types (School) have no Technical/Non-Technical split at
      // all - Supporting Staff there is centrally managed by Principal, so
      // HOD has nothing to create. Backstops the nav-hide in Sidebar.tsx.
      const collegeSnap = await db.collection("colleges").doc(collegeId).get();
      const collegeType = (collegeSnap.data() as { type?: CollegeType } | undefined)?.type;
      if (!hasSupportingStaffSplit(collegeType)) {
        return NextResponse.json(
          { error: "Supporting Staff for your college type is managed centrally by Principal" },
          { status: 403 },
        );
      }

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
          { error: "You manage more than one department - specify which department this staff member belongs to" },
          { status: 400 },
        );
      }
      department = requested || scope.ownDepartmentNames[0] || "";
      if (!department) {
        return NextResponse.json({ error: "Select a department." }, { status: 400 });
      }
    }

    // Library always creates its own unit's staff - fixed, never the
    // client-supplied `body.department` (which is ignored here entirely).
    if (session.role === "LIBRARY") {
      department = unitLabelForHeadRole("LIBRARY") ?? "Library";
    }

    // Designation checked here, after the department is known: a Technical designation can be limited to departments.
    // Non-technical (office) staff need no designation; technical staff still do.
    if (!designation?.trim() && staffCategory === "TECHNICAL") {
      return NextResponse.json({ error: "Designation is required." }, { status: 400 });
    }
    let resolvedDesignation = "" as SupportingStaffDesignation;
    if (designation?.trim()) {
      const designationResult = await resolveDesignation(db, collegeId, staffCategory, designation, department || undefined);
      if ("error" in designationResult) {
        return NextResponse.json({ error: designationResult.error }, { status: 400 });
      }
      resolvedDesignation = designationResult.name as SupportingStaffDesignation;
      // A designation set for some Employee Categories only (Regular / Voucher) - checked for NEW staff only.
      const categoryError = categoryMismatchError(resolvedDesignation, (await fetchDesignationCategories(db, collegeId, staffCategory)).get(resolvedDesignation), body.employeeCategory, "STAFF");
      if (categoryError) return NextResponse.json({ error: categoryError }, { status: 400 });
    }

    // One employee-ID rule for faculty and staff (lib/firestore/employeeIds.ts):
    // not held by another staff member of this college, nor by any faculty member.
    // Employee ID is optional for staff: none given = nothing to check or reserve.
    if (employeeId) {
      const idCheck = await employeeIdTaken(db, collegeId, employeeId);
      if (idCheck.taken) {
        return NextResponse.json({ error: employeeIdTakenMessage(idCheck) }, { status: 409 });
      }
    }

    // Mobile No is the sign-in username, claimed (with the Employee ID) before the login exists - the same path as the
    // import (lib/people/createPerson.ts). No College Email: the login gets a synthetic sign-in address (they sign in
    // with their Mobile No / Employee ID); the record's College Email stays blank.
    const docRef = db.collection("colleges").doc(collegeId).collection("supportingStaff").doc();
    const mobileNo = body.mobileNo;
    const loginEmail = collegeEmail || staffLoginEmailFor(docRef.id);
    const now = new Date();
    const created = await createPersonWithLogin(db, await loadDepartmentIndex(db, collegeId), {
      collegeId,
      collection: "supportingStaff",
      ref: docRef,
      employeeId: employeeId || undefined,
      staffMobile: mobileNo,
      login: {
        email: loginEmail,
        password,
        name: finalName,
        role: "COLLEGE_STAFF",
        profile: {
          designation: designationLabel(resolvedDesignation),
          ...(department ? { department } : {}),
          ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
        },
      },
      record: {
        collegeId,
        ...(department ? { department } : {}),
        employeeId: employeeId ?? "",
        ...(body.apaarFacultyId ? { apaarFacultyId: body.apaarFacultyId } : {}),
        collegeEmail: collegeEmail ?? "",
        ...(body.email ? { email: body.email } : {}),
        mobileNo,
        // Firestore has no ignoreUndefinedProperties, so a wholly-empty list
        // (or one with only blank rows) is left out entirely rather than
        // written as [] - same pattern as Faculty's own additionalPhoneNumbers
        // (src/app/api/college/faculty/route.ts).
        ...((() => {
          const numbers = (body.additionalPhoneNumbers ?? [])
            .map((p) => ({ ...(p.label?.trim() ? { label: p.label.trim() } : {}), number: p.number?.trim() ?? "" }))
            .filter((p) => p.number);
          return numbers.length > 0 ? { additionalPhoneNumbers: numbers } : {};
        })()),
        staffCategory,
        staffGroup,
        employeeCategory: body.employeeCategory,
        designation: resolvedDesignation,
        ...(body.otherDesignationTitle ? { otherDesignationTitle: body.otherDesignationTitle } : {}),
        highestQualification,
        // Computed from Date of Joining, never trusted from client input - same
        // as Faculty's totalYearsOfExperience (src/app/api/college/faculty/route.ts).
        // No "previous experience entries" concept exists for Supporting Staff,
        // so this is purely tenure-since-joining.
        totalYearsOfExperience: experienceBreakdown(undefined, new Date(joiningDate)).total,
        joiningDate: new Date(joiningDate),
        status: "ACTIVE" as FacultyStatus,
        ...(body.supportingStaffProfile ? { supportingStaffProfile: normalizeSupportingStaffProfile(body.supportingStaffProfile) } : {}),
        ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
        // Name (as per PAN) (nameAsPerPan) is stored verbatim, genuinely
        // optional, via this spread. Anything that needs "the" display name
        // reads legalName first - see finalName above and
        // supportingStaffDisplayName() (src/lib/supportingStaff/supportingStaffDisplayName.ts).
        ...buildPersonalDetailsUpdate(body),
        createdAt: now,
        updatedAt: now,
      },
    });
    const actor = await actorOf(db, collegeId, session.uid);
    await writeAuditLog(db, collegeId, {
      action: "SUPPORTING_STAFF_CREATED", performedBy: session.uid, performedByName: actor.name,
      targetId: created.id, details: { name: finalName, employeeId: employeeId ?? "", department },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (isStaffMobileTaken(err)) {
      return NextResponse.json({ error: err.userMessage, code: "STAFF_MOBILE_TAKEN" }, { status: 409 });
    }
    if (isEmployeeIdReserved(err)) {
      return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: err.heldBy }) }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[college/supporting-staff POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
