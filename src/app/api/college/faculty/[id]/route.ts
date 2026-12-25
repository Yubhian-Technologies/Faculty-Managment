export const dynamic = "force-dynamic";

import { standardizeNameFields } from "@/lib/names/personName";
import { cascadeFacultyDisplayName } from "@/lib/faculty/cascadeDisplayName";
import { expireDisplayNames } from "@/lib/faculty/displayNameDirectory";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isEmployeeIdReserved, reserveEmployeeId } from "@/lib/firestore/employeeIdKeys";
import { NextResponse } from "next/server";
import { loadSeatPhrasesByHolder } from "@/lib/roles/seatLabels";
import { COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE, normalizeCollegeEmail } from "@/lib/faculty/changeCollegeEmail";
import { resolvePreviousTeachingUpdate } from "@/lib/faculty/previousTeaching";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { OFFICE_FACULTY_MESSAGE, isOfficeOwnedFaculty } from "@/lib/faculty/facultyGroup";
import { getAdminDb, getAdminAuth } from "@/lib/firebase/admin";
import { employeeIdTaken, employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { syncTrainingEntryCoConductors } from "@/lib/faculty/syncTrainingEntryCoConductors";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { experienceBreakdown, allPreviousExperienceEntries } from "@/lib/faculty/experienceCalc";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import {
  academicProfileFirestoreUpdates, applyAcademicProfileChanges, parseAcademicProfileChanges, touchesTrainingEntries,
  withoutAcademicProfileKeys, type AcademicProfileChanges,
} from "@/lib/faculty/academicProfileChanges";
import { PROMOTION_HISTORY_KEY, DESIGNATION_MANAGED_BY_HISTORY_MESSAGE } from "@/lib/faculty/promotionHistory";
import { designationKey } from "@/lib/designations/config";
import { resolveDesignation } from "@/lib/designations/validate";
import { resolveHonorific, fetchActiveHonorificNames } from "@/lib/honorifics/validate";
import { honorificForPhd } from "@/lib/faculty/phdHonorific";
import { syncLinkedLoginName } from "@/lib/roles/loginSync";
import { migrateFacultyDoc } from "@/lib/faculty/fieldRenames";
import { withLegacyFacultyKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { mobileNoFromBody } from "@/lib/faculty/mobileNo";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { FieldValue } from "firebase-admin/firestore";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { actorOf } from "@/lib/audit/actorOf";
import { isReadOnlyFacultyStatus } from "@/lib/auth/readOnlyAccess";
import { vacateSeatsOnExit, type VacateSeatsResult } from "@/lib/faculty/vacateSeatsOnExit";
import type { Designation, EmployeeCategory, FacultyStatus, TrainingEntry } from "@/types";
import {
  EMPLOYEE_CATEGORY_VALUES, EMPLOYEE_CATEGORY_ERROR_MESSAGE, SELECTABLE_FACULTY_STATUS_VALUES, FACULTY_STATUS_ERROR_MESSAGE,
  FACULTY_STATUS_DATE_FIELD, FACULTY_STATUS_DATE_LABELS,
} from "@/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("facultyMembers")
      .doc(id)
      .get();

    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    // An HOD may only view faculty within their own scope - their own
    // department and its true sub-departments, never a managed/"core"
    // branch (see canHodManageFacultyDepartment's own doc-comment).
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const facultyDept = (snap.data() as { department?: string }).department ?? "";
      if (!canHodManageFacultyDepartment(scope, facultyDept)) {
        return NextResponse.json({ error: "That faculty member is outside your department scope" }, { status: 403 });
      }
    }

    const record = { id: snap.id, ...migrateFacultyDoc(snap.data() ?? {}) } as { userUid?: unknown; seatLabels?: string[] };
    // The positions this person holds ("HOD of CSE"), shown beside their name; display only.
    try {
      const uid = typeof record.userUid === "string" ? record.userUid : "";
      if (uid) {
        const held = (await loadSeatPhrasesByHolder(db, session.collegeId)).get(uid);
        if (held?.length) record.seatLabels = held;
      }
    } catch (err) {
      console.error("[college/faculty/[id] GET] seat labels", err);
    }
    return NextResponse.json({ faculty: record });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const { id } = await params;

    const body = (await readJsonBody(request)) as Partial<{
      employeeId: string;
      apaarFacultyId: string;
      email: string;
      mobileNo: string;
      phone: string; // legacy alias of mobileNo, accepted for one release (see mobileNoFromBody)
      additionalPhoneNumbers: { label?: string; number: string }[];
      collegeEmail: string;
      honorific: string;
      designation: Designation;
      highestQualification: string;
      specialization: string;
      joiningDate: string;
      employeeCategory: EmployeeCategory;
      aicteFacultyId: string;
      status: FacultyStatus;
      resignedDate: string;
      retiredDate: string;
      retainershipDate: string;
      userUid: string;
      academicProfile: Record<string, unknown>;
      // Section-scoped alternative to `academicProfile`: only the keys that changed
      // ({ set, remove }) - see academicProfileChanges.ts. Never combined with it.
      academicProfileChanges: unknown;
      technicalProfile: Record<string, unknown>;
      // Free-text Previous Teaching Assignments (see lib/faculty/previousTeaching.ts). `...LoadedIds` = the ids the editor
      // had loaded: rows someone else added since are kept, only rows the editor removed are dropped.
      previousTeachingAssignments: unknown;
      previousTeachingAssignmentsLoadedIds: unknown;
      profilePhotoUrl: string;
      joiningLetterUrl: string;
      appointmentLetterUrl: string;
      resumeUrl: string;
    }> &
      PersonalDetailsInput;

    const legacyMobileNo = mobileNoFromBody(body);
    if (legacyMobileNo !== undefined) body.mobileNo = legacyMobileNo;

    const db = getAdminDb();
    const ref = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("facultyMembers")
      .doc(id);

    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const facultyDept = (snap.data() as { department?: string }).department ?? "";
      if (!canHodManageFacultyDepartment(scope, facultyDept)) {
        return NextResponse.json({ error: "That faculty member is outside your department scope" }, { status: 403 });
      }
    }

    // College Office: College and Admin records only, before and after the change; it never re-links a login.
    if (session.role === "COLLEGE_OFFICE") {
      const record = snap.data() as { employeeCategory?: string; officeOnly?: unknown };
      const next = { ...record, employeeCategory: body.employeeCategory ?? record.employeeCategory };
      if (!isOfficeOwnedFaculty(record) || !isOfficeOwnedFaculty(next)) {
        return NextResponse.json({ error: OFFICE_FACULTY_MESSAGE }, { status: 403 });
      }
      delete body.userUid;
    }

    // The college email is the faculty member's LOGIN. Changing it here used to rewrite only this record and leave the
    // login, its mirrors and Firebase Auth on the old address. It is changed by the College Office only
    // (PATCH .../college-email); the edit pages re-send the stored value on every save, which is simply ignored.
    if (body.collegeEmail !== undefined) {
      if (normalizeCollegeEmail(body.collegeEmail) !== normalizeCollegeEmail((snap.data() as { collegeEmail?: string }).collegeEmail)) {
        return NextResponse.json({ error: COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE, code: "COLLEGE_EMAIL_MANAGED_BY_OFFICE" }, { status: 409 });
      }
      delete body.collegeEmail;
    }

    // Empty string clears the photo - everything else must be a real upload of
    // ours. Two things this must NOT reject:
    //
    //  - The photo already on the record. The edit form loads the stored URL
    //    into its state and sends it back on every save, so a PATCH that does
    //    not touch the photo still carries it. Re-validating a value we
    //    persisted ourselves is what made "Save Changes" fail with "Invalid
    //    photo URL" for anyone who had a photo, having changed nothing.
    //
    //  - A photo uploaded against the person's LOGIN uid rather than this
    //    faculty doc's id. Both are legitimate: api/upload/profile-photo keys
    //    the path on `targetId || session.uid`, so a faculty member uploading
    //    their own photo gets a uid-keyed path while a Principal uploading it
    //    for them gets a doc-keyed one. 23 of the 24 faculty photos in the
    //    live colleges are uid-keyed, so accepting only the doc id rejected
    //    almost every real record.
    const existingPhotoUrl = (snap.data() as { profilePhotoUrl?: string }).profilePhotoUrl ?? "";
    const facultyUserUid = (snap.data() as { userUid?: string }).userUid ?? "";
    const photoUrlIsOurs = (url: string) =>
      url.startsWith("https://firebasestorage.googleapis.com/") &&
      [id, facultyUserUid].filter(Boolean).some((owner) => url.includes(encodeURIComponent(`profile-photos/${owner}_`)));

    if (
      body.profilePhotoUrl !== undefined &&
      body.profilePhotoUrl !== "" &&
      body.profilePhotoUrl !== existingPhotoUrl &&
      !photoUrlIsOurs(body.profilePhotoUrl)
    ) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    // These fields are mandatory on both the import template and Add Faculty
    // wizard - Edit must not be able to blank one out via a partial PATCH
    // that explicitly sends an empty string for it (a field simply left out
    // of the body is untouched, which is fine). `nameAsPerPan` (Name as per
    // PAN) is deliberately NOT in this list - it's optional; legalName (Full
    // Name as per SSC) is the required, only identity/display name.
    const REQUIRED_IF_PRESENT = [
      "collegeEmail", "mobileNo", "designation", "highestQualification",
      "gender", "legalName", "aadharNo", "panNo", "ratificationStatus",
    ] as const;
    for (const key of REQUIRED_IF_PRESENT) {
      if (body[key] !== undefined && !body[key].trim()) {
        return NextResponse.json({ error: `${key} cannot be blanked out - it is a required field` }, { status: 400 });
      }
    }
    // Only the EMPLOYEE_CATEGORY_VALUES keys are accepted anywhere Employee
    // Category is set - see EmployeeCategory's doc-comment in types/core.ts.
    if (body.employeeCategory !== undefined && !EMPLOYEE_CATEGORY_VALUES.includes(body.employeeCategory)) {
      return NextResponse.json({ error: EMPLOYEE_CATEGORY_ERROR_MESSAGE }, { status: 400 });
    }
    // Only the SELECTABLE_FACULTY_STATUS_VALUES keys are accepted here -
    // INTERVIEW_DONE is system-managed only (set by the hiring pipeline, see
    // provisionFacultyFromOffer/applyOfferDecision), never hand-set via Edit.
    if (body.status !== undefined && !(SELECTABLE_FACULTY_STATUS_VALUES as string[]).includes(body.status)) {
      return NextResponse.json({ error: FACULTY_STATUS_ERROR_MESSAGE }, { status: 400 });
    }
    // Resigned/Retired/Retainership each need their own date on record -
    // whichever field applies to the status this PATCH is setting (see
    // FACULTY_STATUS_DATE_FIELD's own doc-comment in types/core.ts). The Edit
    // page always resends the current status (and its date, if already on
    // file) on every save, so this only ever fires on a genuinely missing date.
    if (body.status !== undefined) {
      const statusDateField = FACULTY_STATUS_DATE_FIELD[body.status];
      if (statusDateField && !body[statusDateField]?.trim()) {
        return NextResponse.json({ error: `${FACULTY_STATUS_DATE_LABELS[statusDateField]} is required` }, { status: 400 });
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    // Employee ID must stay unique by the same rule creation uses - across every
    // college among faculty (the public faculty-profile link is keyed on
    // employeeId alone, see /api/public/faculty-public) and not shared with a
    // supporting-staff member of this college (lib/firestore/employeeIds.ts).
    if (body.employeeId !== undefined && body.employeeId.trim()) {
      const newEmployeeId = body.employeeId.trim();
      const currentEmployeeId = (snap.data() as { employeeId?: string }).employeeId;
      if (newEmployeeId !== currentEmployeeId) {
        const idCheck = await employeeIdTaken(db, session.collegeId, newEmployeeId, { collection: "facultyMembers", id });
        if (idCheck.taken) {
          return NextResponse.json({ error: employeeIdTakenMessage(idCheck) }, { status: 409 });
        }
        try {
          await reserveEmployeeId(db, session.collegeId, newEmployeeId, { collection: "facultyMembers", id });
        } catch (e) {
          if (isEmployeeIdReserved(e)) return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: e.heldBy }) }, { status: 409 });
          throw e;
        }
      }
      updates.employeeId = newEmployeeId;
    }

    // Personal/statutory details (gender, name variants, bank, address, PF
    // number, mother tongue, languages known, height/weight, etc.) - shared
    // builder also used by the create route (POST /api/college/faculty), so
    // an edit persists exactly the fields creation does instead of a second,
    // easily-incomplete hand-rolled whitelist (a prior version of this route
    // omitted pfNumber/motherTongue/languagesKnown/height/weightKg entirely,
    // so those silently failed to save on edit).
    // Name-case standard: upper-case name, title in its own field.
    standardizeNameFields(body);
    Object.assign(updates, buildPersonalDetailsUpdate(body));

    // Non-personal string fields
    const stringFields = [
      "email", "mobileNo", "collegeEmail", "apaarFacultyId", "aicteFacultyId", "designation", "highestQualification",
      "specialization", "employeeCategory", "status", "userUid",
    ] as const;

    for (const key of stringFields) {
      if (body[key] !== undefined) updates[key] = body[key];
    }
    // Once a faculty member has a Promotion History, that history (edited by College Office
    // under Promotion & Salary) decides their current designation - it can't be changed here.
    // Re-sending the value it already has (the Edit page always does) is a harmless no-op.
    const storedProfile = normalizeAcademicProfile((snap.data() as { academicProfile?: unknown }).academicProfile ?? {}) as Record<string, unknown>;
    const storedHistory = storedProfile[PROMOTION_HISTORY_KEY];
    if (Array.isArray(storedHistory) && storedHistory.length > 0 && body.designation !== undefined) {
      const current = (snap.data() as { designation?: string }).designation;
      if (designationKey(body.designation) !== designationKey(current)) {
        return NextResponse.json({ error: DESIGNATION_MANAGED_BY_HISTORY_MESSAGE }, { status: 409 });
      }
      delete updates.designation;
    }
    // Held to this college's own admin-curated Designation Catalog (category
    // FACULTY), same check POST /api/college/faculty runs on create -
    // previously only the Edit dropdown restricted this. Only runs when a
    // designation is actually still slated to be written (the Promotion
    // History guard above may have already deleted it as a no-op resend).
    if (typeof updates.designation === "string") {
      const designationResult = await resolveDesignation(db, session.collegeId, "FACULTY", updates.designation);
      if ("error" in designationResult) {
        return NextResponse.json({ error: designationResult.error }, { status: 400 });
      }
      updates.designation = designationResult.name;
    }
    // One category per faculty member, whatever spelling/casing the caller sent.
    if (typeof updates.highestQualification === "string") {
      updates.highestQualification = normalizeHighestQualification(updates.highestQualification);
    }

    // Honorific is optional and clearable (unlike Designation, blanking it
    // out is allowed - it just means "no honorific recorded"). A non-blank
    // value is still held to this college's own catalog (colleges/{id}/
    // honorifics), same as the create route (POST /api/college/faculty).
    if (body.honorific !== undefined) {
      const rawHonorific = body.honorific.trim();
      if (!rawHonorific) {
        updates.honorific = "";
      } else {
        const honorificResult = await resolveHonorific(db, session.collegeId, rawHonorific);
        if ("error" in honorificResult) {
          return NextResponse.json({ error: honorificResult.error }, { status: 400 });
        }
        updates.honorific = honorificResult.name;
      }
    }

    // Ph.D -> "Dr." (lib/faculty/phdHonorific.ts). Only when this save sets the Highest Qualification, the caller sent no
    // honorific of their own, and none is stored yet - a chosen honorific (or a deliberate blank sent with the request) is never
    // replaced. Setting updates.honorific here means the display-name cascade below (login name, teaching assignments,
    // timetable, sections) carries it exactly like a hand-picked honorific.
    if (body.honorific === undefined && typeof updates.highestQualification === "string") {
      const storedHonorific = (snap.data() as { honorific?: string }).honorific;
      const dr = honorificForPhd(
        { isPhd: updates.highestQualification === "Ph.D", honorific: storedHonorific },
        await fetchActiveHonorificNames(db, session.collegeId),
      );
      if (dr) updates.honorific = dr;
    }

    // Extra contact numbers beyond the primary Mobile No - cleaned/filtered
    // the same way the create route does. Writing [] (not omitting the key)
    // is how a caller clears every extra number back out.
    if (body.additionalPhoneNumbers !== undefined) {
      updates.additionalPhoneNumbers = body.additionalPhoneNumbers
        .map((p) => ({ ...(p.label?.trim() ? { label: p.label.trim() } : {}), number: p.number?.trim() ?? "" }))
        .filter((p) => p.number);
    }

    // Academic profile (Modules 1-5) / Technical profile - mutually exclusive by designation.
    // The edit pages send `academicProfileChanges` (only the keys the tab changed), written
    // as dot-paths so every other key of the stored profile is left exactly as it is;
    // `academicProfile` (the whole object) is still accepted and replaces it wholesale.
    let academicChanges: AcademicProfileChanges | undefined;
    if (body.academicProfileChanges !== undefined) {
      if (body.academicProfile !== undefined) {
        return NextResponse.json({ error: "Send either academicProfile or academicProfileChanges, not both" }, { status: 400 });
      }
      const parsed = parseAcademicProfileChanges(body.academicProfileChanges);
      if (!parsed) return NextResponse.json({ error: "Invalid academicProfileChanges" }, { status: 400 });
      const degreeErr = degreeTypeError(parsed.set);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
      // Promotion History belongs to College Office (PATCH .../promotion-salary) - never written here.
      academicChanges = withoutAcademicProfileKeys(parsed, [PROMOTION_HISTORY_KEY]);
      Object.assign(updates, academicProfileFirestoreUpdates((snap.data() as { academicProfile?: unknown }).academicProfile, academicChanges, FieldValue.delete()));
    } else if (body.academicProfile !== undefined) {
      const degreeErr = degreeTypeError(body.academicProfile);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
      const ap = { ...normalizeAcademicProfile(body.academicProfile) } as Record<string, unknown>;
      // Whole-profile replace must not carry (or drop) Promotion History: keep whatever is stored.
      delete ap[PROMOTION_HISTORY_KEY];
      if (storedProfile[PROMOTION_HISTORY_KEY] !== undefined) ap[PROMOTION_HISTORY_KEY] = storedProfile[PROMOTION_HISTORY_KEY];
      updates.academicProfile = ap;
    }
    if (body.technicalProfile !== undefined) updates.technicalProfile = body.technicalProfile;
    const previousTeaching = resolvePreviousTeachingUpdate(body, snap.data() as { previousTeachingAssignments?: unknown }, () => crypto.randomUUID());
    if (previousTeaching.kind === "error") return NextResponse.json({ error: previousTeaching.error }, { status: 400 });
    if (previousTeaching.kind === "set") updates.previousTeachingAssignments = previousTeaching.value;

    // Date fields
    if (body.joiningDate) updates.joiningDate = new Date(body.joiningDate);
    // Never auto-cleared once set - see FACULTY_STATUS_DATE_FIELD's own
    // doc-comment in types/core.ts.
    if (body.resignedDate) updates.resignedDate = new Date(body.resignedDate);
    if (body.retiredDate) updates.retiredDate = new Date(body.retiredDate);
    if (body.retainershipDate) updates.retainershipDate = new Date(body.retainershipDate);

    // Total Years of Experience (Internal since Date of Joining + External
    // from the Academic/Industry/Research Experience entries) - always
    // recomputed here server-side, never taken from the client, so it can't
    // drift from what Faculty Details/the Faculty List compute live from the
    // same two inputs. Only recomputed when this PATCH actually touches one
    // of those inputs; whichever of academicProfile/joiningDate it doesn't
    // touch falls back to what's already on the doc.
    if (body.academicProfile !== undefined || academicChanges || body.joiningDate) {
      const existing = snap.data() as { academicProfile?: Record<string, unknown>; joiningDate?: FirebaseFirestore.Timestamp };
      const effectiveAcademicProfile = academicChanges
        ? applyAcademicProfileChanges(existing.academicProfile, academicChanges)
        : body.academicProfile !== undefined ? updates.academicProfile : normalizeAcademicProfile(existing.academicProfile);
      const effectiveJoiningDate = body.joiningDate ? new Date(body.joiningDate) : existing.joiningDate;
      updates.totalYearsOfExperience = experienceBreakdown(
        allPreviousExperienceEntries(effectiveAcademicProfile as Parameters<typeof allPreviousExperienceEntries>[0]),
        effectiveJoiningDate
      ).total;
    }

    if (body.profilePhotoUrl !== undefined) updates.profilePhotoUrl = body.profilePhotoUrl;

    // Letter/resume URL fields - validate they are Firebase Storage URLs or empty (clear)
    for (const field of ["joiningLetterUrl", "appointmentLetterUrl", "resumeUrl"] as const) {
      if (body[field] !== undefined) {
        if (body[field] !== "" && !body[field].startsWith("https://firebasestorage.googleapis.com/")) {
          return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
        }
        updates[field] = body[field];
      }
    }

    // A doc not yet migrated may still hold the old-named twin of a key written
    // above (qualification, experienceYears, passportNumber, ...) - drop it so
    // the doc never carries both.
    await ref.update(withLegacyFacultyKeysDeleted(updates, FieldValue.delete()));
    // The record is saved: a display name may have changed, so the cached list of display names is out of date.
    expireDisplayNames(session.collegeId);

    // The record's display name is legalName, honorific-prefixed
    // (facultyDisplayName()) - Name (as per PAN) never feeds it. Recomputed
    // from the POST-update values (this PATCH's legalName/honorific, each
    // falling back to what was already on the doc) so a rename OR an
    // honorific-only change is detected and propagated correctly - a prior
    // version only ever looked at legalName, so adding/changing just the
    // Honorific here never reached the linked login (and everything
    // downstream of it: roleSeats.holderName, departments.hodName, every
    // "HOD: ..." card) even though facultyDisplayName() itself already
    // supported it.
    const before = snap.data() as { legalName?: string; honorific?: string; userUid?: string };
    const newHonorific = updates.honorific !== undefined ? (updates.honorific as string) : before.honorific;
    const newDisplayName = facultyDisplayName({
      legalName: body.legalName !== undefined ? body.legalName : before.legalName,
      honorific: newHonorific,
    });
    const oldDisplayName = facultyDisplayName(before);
    const displayNameChanged = newDisplayName !== oldDisplayName;

    // Best-effort: if this faculty record has a linked system login, keep their
    // name/photo in sync there too - the login doc (colleges/{id}/users) is what
    // panel-member pickers, notifications, and the nav/avatar read from, so edits
    // made here on the faculty details page must propagate or those surfaces show
    // stale data from account creation time. A failure is logged and stamped on
    // this record (loginSyncStatus/loginSyncError) rather than silently dropped -
    // see syncLinkedLoginName's own doc-comment.
    if (body.profilePhotoUrl !== undefined || displayNameChanged) {
      const linkedUid = before.userUid;
      if (linkedUid) {
        const loginSync: Record<string, string> = {};
        if (body.profilePhotoUrl !== undefined) loginSync.profilePhotoUrl = body.profilePhotoUrl;
        if (displayNameChanged) loginSync.name = newDisplayName;
        await syncLinkedLoginName(db, session.collegeId, ref, linkedUid, loginSync);
      }
    }

    // A faculty's display name is copied into teachingAssignments/timetableSlots/
    // Section at assignment/incharge-set time and never re-read afterward - a
    // rename here must be cascaded into every one of those copies or they show
    // the old name forever. Historical Tier-2 records (attendance, marks,
    // payroll, etc.) are deliberately NOT touched - those are point-in-time
    // snapshots, not live state.
    if (displayNameChanged) {
      try {
        const linkedUid = before.userUid;
        const inchargeCandidates = linkedUid && linkedUid !== id ? [linkedUid, id] : [id];
        await cascadeFacultyDisplayName(db, session.collegeId, id, newDisplayName, inchargeCandidates);
      } catch (cascadeErr) {
        console.error("[college/faculty/[id] PATCH] facultyName cascade failed:", cascadeErr);
      }
    }

    if (body.academicProfile !== undefined || (academicChanges && touchesTrainingEntries(academicChanges))) {
      try {
        const storedProfile = (snap.data() as { academicProfile?: { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } }).academicProfile;
        const previousEntries = normalizeAcademicProfile(storedProfile)?.fdpsWorkshopsMoocsCertifications;
        const nextEntries = academicChanges
          ? (applyAcademicProfileChanges(storedProfile, academicChanges) as { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] }).fdpsWorkshopsMoocsCertifications
          : (updates.academicProfile as { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } | undefined)?.fdpsWorkshopsMoocsCertifications;
        await syncTrainingEntryCoConductors(db, session.collegeId, id, newDisplayName || oldDisplayName, previousEntries, nextEntries);
      } catch (syncErr) {
        console.error("[college/faculty/[id] PATCH] co-conductor sync failed:", syncErr);
      }
    }

    // RESIGNED/RETIRED = a read-only login (lib/auth/readOnlyAccess.ts - derived
    // from this very status, nothing else is stored). Being read-only also means
    // holding no seat, so every seat they hold is vacated through the normal seat
    // flow (lib/faculty/vacateSeatsOnExit.ts). In every college, and on ANY save of a person whose status IS RESIGNED/RETIRED - not only
    // the save that changes it - so a vacate that failed, or was skipped for an admin
    // to resolve, is retried by simply saving the record again (it is idempotent: a
    // person holding no seat costs one read and changes nothing). The reverse (back
    // to ACTIVE) restores access by itself but deliberately restores NO seat - an
    // admin assigns it again - and does not run this at all. The status save above is
    // already final: access is derived from it, so even if a seat can't be vacated
    // here no authority lingers; the outcome is recorded on this record
    // (seatVacateStatus) and returned so it is visible.
    let seatVacate: VacateSeatsResult | undefined;
    const previousFacultyData = snap.data() as { status?: string; seatVacateStatus?: string };
    const resultingStatus = body.status ?? previousFacultyData.status;
    const enteredExit = body.status !== undefined && body.status !== previousFacultyData.status && isReadOnlyFacultyStatus(body.status);
    if (isReadOnlyFacultyStatus(resultingStatus) && before.userUid) {
      try {
        const seatActor = await actorOf(db, session.collegeId, session.uid, session.email);
        const outcome = await vacateSeatsOnExit(
          db, session.collegeId, before.userUid, { name: newDisplayName || oldDisplayName || "This person", status: String(resultingStatus) }, seatActor
        );
        const detail = [
          ...outcome.failed.map((f) => `${f.seat}: ${f.error}`),
          ...outcome.skipped.map((x) => `${x.seat}: ${x.reason}`),
        ];
        // Only report (and write) when there is something to say: the save that moved them into
        // an exited status always reports; a later re-save only when it vacated/flagged something
        // or cleared an earlier flag.
        const hadFlag = !!previousFacultyData.seatVacateStatus;
        // Also flag any active current-semester teaching assignments so the HOD/Principal knows classes must be reassigned.
        let activeAssignmentsCount = 0;
        if (enteredExit || isReadOnlyFacultyStatus(resultingStatus)) {
          const taDocs = (await db.collection("colleges").doc(session.collegeId).collection("teachingAssignments").where("facultyId", "==", id).get()).docs
            .map((d) => d.data() as { isPast?: boolean; semesterStatus?: string; timetableSemester?: number | null; courseId?: string; year?: number | null })
            .filter((a) => !a.isPast && a.semesterStatus !== "ENDED");
          if (taDocs.length > 0) {
            const semStatus = assignmentSemesterClassifier(db, session.collegeId);
            const states = await Promise.all(taDocs.map((a) => semStatus(a)));
            activeAssignmentsCount = states.filter((s) => s === "CURRENT").length;
            if (activeAssignmentsCount > 0) {
              detail.push(`Teaching Assignments: still assigned to ${activeAssignmentsCount} active class(es) — replace faculty on Teaching Assignments.`);
            }
          }
        }
        if (enteredExit || outcome.vacated.length > 0 || detail.length > 0 || hadFlag) seatVacate = outcome;
        if (detail.length > 0) {
          await ref.update({ seatVacateStatus: outcome.failed.length > 0 ? "FAILED" : "NEEDS_ATTENTION", seatVacateDetail: detail, updatedAt: new Date() });
        } else if (hadFlag) {
          await ref.update({ seatVacateStatus: FieldValue.delete(), seatVacateDetail: FieldValue.delete() });
        }
      } catch (seatErr) {
        console.error("[college/faculty/[id] PATCH] seat vacate failed:", seatErr);
        await ref.update({ seatVacateStatus: "FAILED", seatVacateDetail: [String(seatErr instanceof Error ? seatErr.message : seatErr)], updatedAt: new Date() }).catch(() => {});
      }
    }

    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }

    await writeAuditLogSafe(db, session.collegeId, { action: "FACULTY_UPDATED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { name: newDisplayName || oldDisplayName, fields: Object.keys(updates).filter((k) => k !== "updatedAt") } });

    return NextResponse.json({ success: true, ...(seatVacate ? { seatVacate } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;

    const db = getAdminDb();
    const ref = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("facultyMembers")
      .doc(id);

    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    const facultyData = snap.data() as { legalName?: string; userUid?: string; department?: string };

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodManageFacultyDepartment(scope, facultyData.department ?? "")) {
        return NextResponse.json({ error: "That faculty member is outside your department scope" }, { status: 403 });
      }
    }

    // Refuse to hard-delete a faculty member who still has live teaching
    // assignments/timetable slots - deleting the doc out from under them would
    // orphan those references (facultyId pointing at nothing). Use the
    // RESIGNED/RETIRED status instead, which keeps the record (and every
    // assignment that names it) intact.
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const [assignmentSnap, slotSnap] = await Promise.all([
      collegeRef.collection("teachingAssignments").where("facultyId", "==", id).limit(1).get(),
      collegeRef.collection("timetableSlots").where("facultyId", "==", id).limit(1).get(),
    ]);
    if (!assignmentSnap.empty || !slotSnap.empty) {
      return NextResponse.json(
        {
          error:
            "This faculty member still has active teaching assignments or timetable slots. Remove/reassign those first, or set their status to Resigned/Retired instead of deleting the record.",
        },
        { status: 409 }
      );
    }

    await ref.delete();
    // The record is gone, so its display name must leave the cached list of display names.
    expireDisplayNames(session.collegeId);

    // Also remove the linked login account - otherwise it lingers in
    // colleges/{id}/users forever and keeps showing up in panel-member
    // pickers, staff lists, etc. even though the faculty record is gone.
    const linkedUid = facultyData.userUid;
    if (linkedUid) {
      await db.collection("colleges").doc(session.collegeId).collection("users").doc(linkedUid).delete();
      await db.collection("systemUsers").doc(linkedUid).delete();

      // Best-effort: remove the Firebase Auth account too. If it fails, the
      // Firestore records are still gone, which is what the UI reads from.
      try {
        const auth = await getAdminAuth();
        await auth.deleteUser(linkedUid);
      } catch (authErr) {
        console.warn("[college/faculty/[id] DELETE] Auth deletion failed (non-fatal):", authErr);
      }
    }

    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }

    await db.collection("colleges").doc(session.collegeId).collection("auditLogs").add({
      collegeId: session.collegeId,
      action: "FACULTY_DELETED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: id,
      details: { name: facultyDisplayName(facultyData) },
      timestamp: new Date(),
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
