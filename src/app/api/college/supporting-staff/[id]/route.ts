export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { formatNameWithTitle } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isEmployeeIdReserved, reserveEmployeeId } from "@/lib/firestore/employeeIdKeys";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { employeeIdTaken, employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { canRoleAccessStaff, canRoleEditStaff, canRoleMoveStaffGroup } from "@/lib/supportingStaff/roleCategory";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { resolveDesignation } from "@/lib/designations/validate";
import { designationLabel } from "@/lib/designations/config";
import { syncLinkedLoginName } from "@/lib/roles/loginSync";
import { parseStaffEdit } from "@/lib/supportingStaff/newStaffSchema";
import { supportingStaffPersonalUpdate } from "@/lib/supportingStaff/personalUpdate";
import type { PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { isStaffMobileTaken, releaseStaffMobile, reserveStaffMobile } from "@/lib/supportingStaff/staffMobile";
import { normalizeStaffMobile } from "@/lib/supportingStaff/staffLoginIdentity";
import { normalizeSupportingStaffProfile } from "@/lib/faculty/academicProfileCompat";
import { migrateSupportingStaffDoc } from "@/lib/faculty/fieldRenames";
import { withLegacyPersonalKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { experienceBreakdown } from "@/lib/faculty/experienceCalc";
import { FieldValue } from "firebase-admin/firestore";
import type { StaffGroup, SupportingStaffCategory, SupportingStaffDesignation, EmploymentType, FacultyStatus, StaffEmployeeCategory } from "@/types";

// HOD may only reach Department-group records within their own (or owned
// child) department, never a managed/grouped branch - mirrors
// canHodManageFacultyDepartment's use in faculty/[id]/route.ts (a sub-HOD
// managing a shared branch never owns that branch's staff roster either).
async function hodCanAccessStaff(
  db: FirebaseFirestore.Firestore, collegeId: string, uid: string, staffDepartment: string | undefined,
): Promise<boolean> {
  const scope = await getHodDepartmentScope(db, collegeId, uid);
  return !!staffDepartment && canHodManageFacultyDepartment(scope, staffDepartment);
}

// Library's equivalent of hodCanAccessStaff - a single fixed unit name
// instead of a dynamic scope lookup, since Library is always exactly one unit.
function libraryCanAccessStaff(staffDepartment: string | undefined): boolean {
  return !!staffDepartment && staffDepartment === unitLabelForHeadRole("LIBRARY");
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("SUPER_ADMIN", "COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "LIBRARY");
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("supportingStaff").doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    const staffData = snap.data() as { staffCategory?: SupportingStaffCategory; department?: string };

    // View access: same group rule as the list GET (roleCategory.ts).
    if (!canRoleAccessStaff(session.role, staffData)) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    if (session.role === "HOD" && !(await hodCanAccessStaff(db, session.collegeId, session.uid, staffData.department))) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    if (session.role === "LIBRARY" && !libraryCanAccessStaff(staffData.department)) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    return NextResponse.json({ staff: { id: snap.id, ...migrateSupportingStaffDoc(snap.data() ?? {}) } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/supporting-staff/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "LIBRARY");
    const { id } = await params;

    const body = (await readJsonBody(request)) as Partial<{
      nameAsPerPan: string;
      employeeId: string;
      apaarFacultyId: string;
      email: string;
      mobileNo: string;
      additionalPhoneNumbers: { label?: string; number: string }[];
      collegeEmail: string;
      staffCategory: SupportingStaffCategory;
      staffGroup: StaffGroup;
      designation: SupportingStaffDesignation;
      otherDesignationTitle: string;
      department: string;
      highestQualification: string;
      joiningDate: string;
      dateOfBirth: string;
      employmentType: EmploymentType;
      employeeCategory: StaffEmployeeCategory;
      status: FacultyStatus;
      gender: string;
      legalName: string;
      nameAsPerAadhar: string;
      fatherName: string;
      motherName: string;
      religion: string;
      caste: string;
      subCaste: string;
      aadharNo: string;
      panNo: string;
      passportNo: string;
      bankAccountNumber: string;
      ifscCode: string;
      bankName: string;
      bankBranch: string;
      bankOtherDetails: string;
      emergencyContactName: string;
      emergencyContactRelation: string;
      emergencyContactMobileNo: string;
      maritalStatus: string;
      spouseName: string;
      numberOfChildren: number;
      temporaryAddress: string;
      permanentAddressSameAsTemporary: boolean;
      permanentAddress: string;
      bloodGroup: string;
      userUid: string;
      supportingStaffProfile: Record<string, unknown>;
      profilePhotoUrl: string;
      joiningLetterUrl: string;
      appointmentLetterUrl: string;
    } & Pick<PersonalDetailsInput, "motherTongue" | "languagesKnown" | "height" | "weightKg" | "pfNumber" | "uanNumber" | "esiNumber">>;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("supportingStaff").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    const current = snap.data() as { staffCategory?: SupportingStaffCategory; staffGroup?: StaffGroup };
    const currentCategory = current.staffCategory ?? "NON_TECHNICAL";
    const currentGroup = staffGroupOf(current);
    if (!canRoleEditStaff(session.role, current)) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    // Principal / VP may not turn a record Technical (they can't edit those).
    if (body.staffCategory !== undefined && body.staffCategory !== currentCategory
      && !canRoleEditStaff(session.role, { ...current, staffCategory: body.staffCategory })) {
      return NextResponse.json({ error: "You cannot change the staff category." }, { status: 403 });
    }
    if (body.staffGroup !== undefined) {
      if (!["DEPT", "COLLEGE", "ADMIN"].includes(body.staffGroup)) {
        return NextResponse.json({ error: "Select a staff group." }, { status: 400 });
      }
      if (!canRoleMoveStaffGroup(session.role, currentGroup, body.staffGroup)) {
        return NextResponse.json({ error: "You cannot move this staff member to that group." }, { status: 403 });
      }
    }
    if (session.role === "HOD") {
      const staffDept = (snap.data() as { department?: string }).department;
      if (!(await hodCanAccessStaff(db, session.collegeId, session.uid, staffDept))) {
        return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      }
      if (body.department !== undefined) {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        if (!canHodManageFacultyDepartment(scope, body.department)) {
          return NextResponse.json({ error: "This department is not yours or one of your sub-departments." }, { status: 403 });
        }
      }
    }
    if (session.role === "LIBRARY") {
      const staffDept = (snap.data() as { department?: string }).department;
      if (!libraryCanAccessStaff(staffDept)) {
        return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      }
      // Can't move a Library staff record out of Library via edit.
      if (body.department !== undefined && body.department !== unitLabelForHeadRole("LIBRARY")) {
        return NextResponse.json({ error: "Cannot reassign this staff member out of Library" }, { status: 403 });
      }
    }

    // The value already on the record always passes - the edit form loads the
    // stored URL into its state and sends it back on every save, so a PATCH
    // that does not touch the photo still carries it. Re-validating a value we
    // persisted ourselves is what made Save fail with "Invalid photo URL"
    // having changed nothing (see api/college/faculty/[id]).
    const existingPhotoUrl = (snap.data() as { profilePhotoUrl?: string }).profilePhotoUrl ?? "";
    const staffUserUid = (snap.data() as { userUid?: string }).userUid ?? "";
    if (
      body.profilePhotoUrl !== undefined &&
      body.profilePhotoUrl !== "" &&
      body.profilePhotoUrl !== existingPhotoUrl &&
      (!body.profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/") ||
        ![id, staffUserUid].filter(Boolean).some((owner) =>
          body.profilePhotoUrl!.includes(encodeURIComponent(`profile-photos/${owner}_`))))
    ) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    // College Email is the login username and this route does not change the login, so once a login exists the
    // record's address is fixed - and a login made without one (they sign in with their Mobile No) can't gain one
    // here either, since it would not sign in. The form sends it back on every save: the same address is simply not
    // written.
    const login = snap.data() as { userUid?: string; collegeEmail?: string };
    if (body.collegeEmail !== undefined && login.userUid) {
      if (String(body.collegeEmail ?? "").trim().toLowerCase() !== String(login.collegeEmail ?? "").trim().toLowerCase()) {
        return NextResponse.json({
          error: login.collegeEmail
            ? "College Email is the login username and cannot be changed here."
            : "This staff member's login was made without a College Email (they sign in with their Mobile No), so one can't be added here.",
        }, { status: 409 });
      }
      delete body.collegeEmail;
    }

    // Same rules as Add, for the values that change.
    const parsed = parseStaffEdit(body, migrateSupportingStaffDoc(snap.data() ?? {}));
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    Object.assign(body, parsed.data);

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.employeeId !== undefined && body.employeeId.trim()) {
      const newEmployeeId = body.employeeId.trim();
      const currentEmployeeId = (snap.data() as { employeeId?: string }).employeeId;
      if (newEmployeeId !== currentEmployeeId) {
        // Same rule as creation (lib/firestore/employeeIds.ts): not held by another
        // staff member of this college AND not by any faculty member.
        const idCheck = await employeeIdTaken(db, session.collegeId, newEmployeeId, { collection: "supportingStaff", id });
        if (idCheck.taken) {
          return NextResponse.json({ error: employeeIdTakenMessage(idCheck) }, { status: 409 });
        }
        try {
          await reserveEmployeeId(db, session.collegeId, newEmployeeId, { collection: "supportingStaff", id });
        } catch (e) {
          if (isEmployeeIdReserved(e)) return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: e.heldBy }) }, { status: 409 });
          throw e;
        }
      }
      updates.employeeId = newEmployeeId;
    }

    if (typeof body.legalName === "string") body.legalName = formatNameWithTitle(body.legalName); // Name-case standard
    const stringFields = [
      "nameAsPerPan", "apaarFacultyId", "email", "mobileNo", "collegeEmail", "staffCategory", "designation", "otherDesignationTitle",
      "department", "highestQualification", "employmentType", "employeeCategory", "status", "gender", "legalName", "nameAsPerAadhar",
      "fatherName", "motherName", "religion", "caste", "subCaste", "aadharNo", "passportNo",
      "bankAccountNumber", "bankName", "bankBranch", "bankOtherDetails",
      "emergencyContactName", "emergencyContactRelation", "emergencyContactMobileNo",
      "userUid",
      "maritalStatus", "spouseName", "temporaryAddress", "permanentAddress", "bloodGroup",
    ] as const;

    // These fields are mandatory on both the import template and Add Staff
    // wizard - Edit must not be able to blank one out via a partial PATCH
    // that explicitly sends an empty string for it. Name (as per PAN) and
    // Name (as per Aadhar) are deliberately excluded - both are optional.
    // College Email and Employee ID are optional for staff (they sign in with their Mobile No).
    const REQUIRED_IF_PRESENT = [
      "mobileNo", "designation", "highestQualification", "employmentType", "employeeCategory",
      "gender", "legalName", "aadharNo", "panNo",
    ] as const;
    for (const key of REQUIRED_IF_PRESENT) {
      // A non-technical (office) staff member may have no designation.
      if (key === "designation" && ((body.staffCategory ?? currentCategory) as string) === "NON_TECHNICAL") continue;
      if (body[key] !== undefined && !body[key].trim()) {
        return NextResponse.json({ error: `${key} cannot be blanked out - it is a required field` }, { status: 400 });
      }
    }

    for (const key of stringFields) {
      if (body[key] !== undefined) updates[key] = body[key];
    }
    // Stored even when the category changes and no group was sent, so a category edit never moves a person between owners.
    if (body.staffGroup !== undefined) updates.staffGroup = body.staffGroup;
    else if (body.staffCategory !== undefined && body.staffCategory !== currentCategory) updates.staffGroup = currentGroup;

    // Held to this college's own admin-curated Designation Catalog for the
    // effective category (the new one if this same PATCH is also changing
    // staffCategory, else the record's current one) - same check the Add
    // Staff route and bulk-import route run; previously only the Edit
    // dropdown restricted this.
    if (typeof updates.designation === "string" && updates.designation.trim()) {
      const effectiveCategory = (body.staffCategory ?? currentCategory) as SupportingStaffCategory;
      // Department limits apply only when the designation or department is actually changing - an unchanged
      // record never becomes unsaveable because a designation was later limited to other departments.
      const cur = snap.data() as { designation?: string; department?: string };
      const effectiveDepartment = (body.department ?? cur.department ?? "").trim();
      const changing = updates.designation !== cur.designation || (body.department !== undefined && body.department !== cur.department);
      const designationResult = await resolveDesignation(
        db, session.collegeId, effectiveCategory, updates.designation, changing && effectiveDepartment ? effectiveDepartment : undefined,
      );
      if ("error" in designationResult) {
        return NextResponse.json({ error: designationResult.error }, { status: 400 });
      }
      updates.designation = designationResult.name;
    }

    if (body.panNo !== undefined) updates.panNo = body.panNo.toUpperCase();
    if (body.ifscCode !== undefined) updates.ifscCode = body.ifscCode.toUpperCase();

    // Mother Tongue, Languages Known, Height, Weight, PF / UAN / ESI Number: shown in the Personal Details editor and
    // stored by Add, but this route never listed them, so an edit silently dropped them. Same builder as Add.
    {
      const personal = supportingStaffPersonalUpdate(body as PersonalDetailsInput);
      for (const key of ["motherTongue", "languagesKnown", "height", "weightKg", "pfNumber", "uanNumber", "esiNumber"]) {
        if (key in personal) updates[key] = personal[key];
      }
    }

    if (body.numberOfChildren !== undefined) updates.numberOfChildren = Number(body.numberOfChildren);
    if (body.permanentAddressSameAsTemporary !== undefined) updates.permanentAddressSameAsTemporary = body.permanentAddressSameAsTemporary;

    // Extra contact numbers beyond the primary Mobile No - cleaned/filtered
    // the same way the create route does. Writing [] (not omitting the key)
    // is how a caller clears every extra number back out. Mirrors Faculty's
    // own handling (PATCH /api/college/faculty/[id]).
    if (body.additionalPhoneNumbers !== undefined) {
      updates.additionalPhoneNumbers = body.additionalPhoneNumbers
        .map((p) => ({ ...(p.label?.trim() ? { label: p.label.trim() } : {}), number: p.number?.trim() ?? "" }))
        .filter((p) => p.number);
    }

    if (body.supportingStaffProfile !== undefined) updates.supportingStaffProfile = normalizeSupportingStaffProfile(body.supportingStaffProfile);

    if (body.joiningDate) {
      updates.joiningDate = new Date(body.joiningDate);
      // Recomputed here, same as Faculty's totalYearsOfExperience (PATCH
      // /api/college/faculty/[id]) - never taken from client input. No
      // "previous experience entries" concept exists for Supporting Staff, so
      // this is purely tenure-since-joining.
      updates.totalYearsOfExperience = experienceBreakdown(undefined, new Date(body.joiningDate)).total;
    }
    if (body.dateOfBirth) updates.dateOfBirth = new Date(body.dateOfBirth);

    if (body.profilePhotoUrl !== undefined) updates.profilePhotoUrl = body.profilePhotoUrl;

    for (const field of ["joiningLetterUrl", "appointmentLetterUrl"] as const) {
      if (body[field] !== undefined) {
        if (body[field] !== "" && !body[field].startsWith("https://firebasestorage.googleapis.com/")) {
          return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
        }
        updates[field] = body[field];
      }
    }

    // Mobile No is the sign-in username, unique across all staff of all colleges (staffMobile.ts): a CHANGED number
    // is claimed before the write (the old claim goes stale by itself) and given back if the write fails. An
    // unchanged number sent back is never re-judged.
    const storedMobile = normalizeStaffMobile((snap.data() as { mobileNo?: unknown }).mobileNo);
    const newMobile = typeof updates.mobileNo === "string" ? normalizeStaffMobile(updates.mobileNo) : "";
    const mobileChanging = !!newMobile && newMobile !== storedMobile;
    if (mobileChanging) {
      try {
        await reserveStaffMobile(db, session.collegeId, newMobile, id);
      } catch (e) {
        if (isStaffMobileTaken(e)) return NextResponse.json({ error: e.userMessage, code: "STAFF_MOBILE_TAKEN" }, { status: 409 });
        throw e;
      }
    }

    // Drop the old-named twin of any personal key written above on a not-yet-migrated doc.
    try {
      await ref.update(withLegacyPersonalKeysDeleted(updates, FieldValue.delete()));
    } catch (writeErr) {
      if (mobileChanging) await releaseStaffMobile(db, session.collegeId, newMobile, id);
      throw writeErr;
    }

    if (
      body.profilePhotoUrl !== undefined || body.nameAsPerPan !== undefined || body.legalName !== undefined
      || body.department !== undefined || body.designation !== undefined
    ) {
      const linkedUid = (snap.data() as { userUid?: string }).userUid;
      if (linkedUid) {
        const loginSync: Record<string, string> = {};
        if (body.profilePhotoUrl !== undefined) loginSync.profilePhotoUrl = body.profilePhotoUrl;
        // The login's display name follows Full Name (as per SSC) first, Name
        // (as per PAN) only as a fallback - same precedence as the record's
        // own creation (POST's finalName) and supportingStaffDisplayName().
        // Recomputed from whichever of the two changed here, merged with
        // whatever the current doc already holds for the other.
        if (body.nameAsPerPan !== undefined || body.legalName !== undefined) {
          const current = snap.data() as { nameAsPerPan?: string; legalName?: string };
          const effectiveLegalName = body.legalName !== undefined ? body.legalName : current.legalName;
          const effectiveName = body.nameAsPerPan !== undefined ? body.nameAsPerPan : current.nameAsPerPan;
          loginSync.name = effectiveLegalName?.trim() || effectiveName?.trim() || "";
        }
        // The login doc's own `department` (colleges/{id}/users/{uid}) is what
        // resolveCollegeStaffUnitRoster (src/lib/attendance/rosterMonthlyExport.ts)
        // reads to build a unit head's monthly attendance-export roster for
        // this COLLEGE_STAFF login - left unsynced, a department reassignment
        // here (e.g. College Office moving a Non-Technical staff member to a
        // different unit) silently left them filed under their old unit for
        // that export. "" is a valid, intentional value (cleared back to
        // "Centrally managed / no department"), so this is keyed on
        // `!== undefined`, not truthiness, same as every other field here.
        if (body.department !== undefined) loginSync.department = body.department;
        // The login doc's own `designation` is display-only everywhere it's
        // read today, but left stale there too on the same principle as
        // department/name above - a promotion/title change here must
        // propagate rather than leave the login showing the pre-edit title
        // indefinitely. `updates.designation` (not `body.designation`) is
        // used here - it's already been resolved to its canonical catalog
        // value by resolveDesignation above, same as what POST stores on the
        // login at creation (designationLabel(resolvedDesignation)).
        if (body.designation !== undefined) loginSync.designation = designationLabel(updates.designation as string);
        // A failure is logged and stamped on this record (loginSyncStatus/
        // loginSyncError) rather than silently dropped - see
        // syncLinkedLoginName's own doc-comment.
        await syncLinkedLoginName(db, session.collegeId, ref, linkedUid, loginSync);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/supporting-staff/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "LIBRARY");
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("supportingStaff").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    const staffData = migrateSupportingStaffDoc(snap.data() ?? {}) as { nameAsPerPan?: string; legalName?: string; userUid?: string; staffCategory?: SupportingStaffCategory; staffGroup?: StaffGroup; department?: string };

    if (!canRoleEditStaff(session.role, staffData)) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    if (session.role === "HOD" && !(await hodCanAccessStaff(db, session.collegeId, session.uid, staffData.department))) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    if (session.role === "LIBRARY" && !libraryCanAccessStaff(staffData.department)) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    await ref.delete();

    const linkedUid = staffData.userUid;
    if (linkedUid) {
      await db.collection("colleges").doc(session.collegeId).collection("users").doc(linkedUid).delete();
      await db.collection("systemUsers").doc(linkedUid).delete();

      try {
        const { getAdminAuth } = await import("@/lib/firebase/admin");
        const auth = await getAdminAuth();
        await auth.deleteUser(linkedUid);
      } catch (authErr) {
        console.warn("[college/supporting-staff/[id] DELETE] Auth deletion failed (non-fatal):", authErr);
      }
    }

    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }

    await writeAuditLogSafe(db, session.collegeId, { action: "SUPPORTING_STAFF_DELETED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { name: supportingStaffDisplayName(staffData) } });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/supporting-staff/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
