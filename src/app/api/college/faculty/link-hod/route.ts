export const dynamic = "force-dynamic";

import { expireDisplayNames } from "@/lib/faculty/displayNameDirectory";
import { employeeIdTaken, employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { isEmployeeIdReserved, releaseEmployeeId, reserveEmployeeId } from "@/lib/firestore/employeeIdKeys";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { DEPARTMENT_NOT_FOUND, isKnownFacultyDepartment } from "@/lib/departments/knownDepartment";
import { mobileWarnings } from "@/lib/faculty/mobileDuplicate";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { forgetHeldRoles } from "@/lib/auth/liveRoles";
import { experienceBreakdown, allPreviousExperienceEntries } from "@/lib/faculty/experienceCalc";
import { mobileNoFromBody } from "@/lib/faculty/mobileNo";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { normalizePreviousTeachingAssignments } from "@/lib/faculty/previousTeaching";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import type { Designation, FacultyStatus } from "@/types";
import { SELECTABLE_FACULTY_STATUS_VALUES, FACULTY_STATUS_ERROR_MESSAGE, FACULTY_STATUS_DATE_FIELD, FACULTY_STATUS_DATE_LABELS } from "@/types";

// An HOD or Sub-HOD login (Department.hodUid/hodName, role "HOD" on their
// `users` doc) is "just a normal HOD account, no separate role" - it never
// gets a `facultyMembers` record of its own (no HOD-creation flow writes
// one - see CreateHodDialog/POST /api/college/users), so a Sub-HOD shows up
// on the Faculty Register only as a bare name, with none of the rich profile
// (Personal Details/Academic Qualification/Research/.../Teaching Load) a
// regular faculty member has. This route completes that gap: it creates a
// facultyMembers doc for an ALREADY-EXISTING login, unlike POST
// /api/college/faculty which always mints a brand new Firebase Auth account
// - reusing that route here would either fail (their email is already
// registered) or, worse, create a second, disconnected login for the same
// person.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");

    const body = (await readJsonBody(request)) as {
      linkUid: string;
      department: string;
      employeeId: string;
      apaarFacultyId?: string;
      mobileNo?: string;
      phone?: string; // legacy alias of mobileNo, accepted for one release (see mobileNoFromBody)
      additionalPhoneNumbers?: { label?: string; number: string }[];
      designation: Designation;
      highestQualification: string;
      specialization?: string;
      joiningDate: string;
      aicteFacultyId?: string;
      status?: FacultyStatus;
      resignedDate?: string;
      retiredDate?: string;
      retainershipDate?: string;
      academicProfile?: Record<string, unknown>;
      technicalProfile?: Record<string, unknown>;
      previousTeachingAssignments?: unknown;
      profilePhotoUrl?: string;
    } & PersonalDetailsInput;

    const {
      linkUid, department, employeeId, designation, highestQualification,
      joiningDate, profilePhotoUrl,
    } = body;

    if (!linkUid || !department || !employeeId || !designation || !highestQualification || !joiningDate) {
      return NextResponse.json({ error: "Fill in all required fields." }, { status: 400 });
    }
    // Status is selectable on the Add Faculty wizard's link-mode flow too
    // (defaults to ACTIVE when not sent) - see POST /api/college/faculty for
    // the same validation.
    const status: FacultyStatus = body.status ?? "ACTIVE";
    if (!(SELECTABLE_FACULTY_STATUS_VALUES as string[]).includes(status)) {
      return NextResponse.json({ error: FACULTY_STATUS_ERROR_MESSAGE }, { status: 400 });
    }
    // Previous Teaching Assignments (free text) - see POST /api/college/faculty.
    const previousTeachingResult = body.previousTeachingAssignments === undefined
      ? { ok: true as const, value: [] }
      : normalizePreviousTeachingAssignments(body.previousTeachingAssignments, () => crypto.randomUUID(), new Set());
    if (!previousTeachingResult.ok) return NextResponse.json({ error: previousTeachingResult.error }, { status: 400 });
    const previousTeaching = previousTeachingResult.value;
    const statusDateField = FACULTY_STATUS_DATE_FIELD[status];
    if (statusDateField && !body[statusDateField]?.trim()) {
      return NextResponse.json({ error: `${FACULTY_STATUS_DATE_LABELS[statusDateField]} is required` }, { status: 400 });
    }
    // Same personal-detail requirements as the default create flow (POST
    // /api/college/faculty) - link mode only skips collegeEmail/password
    // since it reuses an existing login, not the personal-detail fields.
    if (!mobileNoFromBody(body) || !body.legalName || !body.gender || !body.dateOfBirth || !body.aadharNo || !body.panNo || !body.ratificationStatus) {
      return NextResponse.json({ error: "Missing required personal details - Mobile No, Full Name (as per SSC), Gender, Date of Birth, Aadhar No, PAN No, and Ratification Status are all required" }, { status: 400 });
    }
    if (profilePhotoUrl !== undefined && !profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/")) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      if (!canHodManageFacultyDepartment(scope, department)) {
        return NextResponse.json(
          { error: "This department is not yours or one of your sub-departments." },
          { status: 403 },
        );
      }
    }

    const departmentIndex = await loadDepartmentIndex(db, collegeId);
    if (!isKnownFacultyDepartment(departmentIndex, department)) {
      return NextResponse.json({ error: DEPARTMENT_NOT_FOUND }, { status: 400 });
    }

    // The target login must actually BE this department's recorded HOD -
    // otherwise any caller could hand-craft a request to attach a faculty
    // profile to an arbitrary login they merely guessed the uid of.
    const targetUserSnap = await db.collection("colleges").doc(collegeId).collection("users").doc(linkUid).get();
    if (!targetUserSnap.exists) {
      return NextResponse.json({ error: "That login no longer exists" }, { status: 404 });
    }
    const targetUser = targetUserSnap.data() as { role?: string; department?: string; departments?: string[]; email?: string; name?: string };
    const targetDepartments = targetUser.departments && targetUser.departments.length > 0 ? targetUser.departments : (targetUser.department ? [targetUser.department] : []);
    const isThisDepartmentsHod = targetUser.role === "HOD" && targetDepartments.includes(department);
    // The Principal / VP / College Admin can also put any teaching-capable
    // login on a department's roster: faculty who have no profile yet, and
    // office logins (e.g. a College Admin who also teaches) - see below.
    const isCollegeLevel = session.role !== "HOD";
    const isAdoptable = isCollegeLevel && (targetUser.role === "PANEL_MEMBER" || targetUser.role === "COLLEGE_OFFICE");
    if (!isThisDepartmentsHod && !isAdoptable) {
      return NextResponse.json({ error: "That login can't be added to the faculty roster" }, { status: 400 });
    }

    // Idempotent - a second attempt (e.g. a page double-submit, or someone
    // else completing it moments earlier) returns the existing record instead
    // of creating a duplicate faculty profile for the same login.
    const existingForUid = await db.collection("colleges").doc(collegeId).collection("facultyMembers")
      .where("userUid", "==", linkUid).limit(1).get();
    if (!existingForUid.empty) {
      return NextResponse.json({ id: existingForUid.docs[0].id, alreadyExists: true }, { status: 200 });
    }

    // The same Employee ID rule as every other way of adding faculty (lib/firestore/employeeIds.ts).
    const idCheck = await employeeIdTaken(db, collegeId, employeeId);
    if (idCheck.taken) {
      return NextResponse.json({ error: employeeIdTakenMessage(idCheck) }, { status: 409 });
    }

    const now = new Date();
    const docRef = db.collection("colleges").doc(collegeId).collection("facultyMembers").doc();

    const owner = { collection: "facultyMembers" as const, id: docRef.id };
    const record = stampDepartmentIds({
      collegeId,
      department,
      employeeId,
      ...(body.apaarFacultyId ? { apaarFacultyId: body.apaarFacultyId } : {}),
      // Name (as per PAN) is written by buildPersonalDetailsUpdate below
      // (nameAsPerPan); Full Name (as per SSC), already required above
      // (body.legalName), is the only display name.
      // The login's own email is the source of truth for collegeEmail - never
      // trust a client-submitted value for it here, since there is no new
      // Auth account being created for it to actually match.
      collegeEmail: targetUser.email ?? "",
      mobileNo: mobileNoFromBody(body) ?? "",
      ...((() => {
        const numbers = (body.additionalPhoneNumbers ?? [])
          .map((p) => ({ ...(p.label?.trim() ? { label: p.label.trim() } : {}), number: p.number?.trim() ?? "" }))
          .filter((p) => p.number);
        return numbers.length > 0 ? { additionalPhoneNumbers: numbers } : {};
      })()),
      designation,
      highestQualification: normalizeHighestQualification(highestQualification),
      specialization: body.specialization ?? "",
      // Total Years of Experience - computed server-side, same as POST
      // /api/college/faculty and PATCH /api/college/faculty/[id], never
      // trusted from the client.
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
      userUid: linkUid,
      ...(body.academicProfile ? { academicProfile: normalizeAcademicProfile(body.academicProfile) } : {}),
      ...(body.technicalProfile ? { technicalProfile: body.technicalProfile } : {}),
      ...(previousTeaching.length > 0 ? { previousTeachingAssignments: previousTeaching } : {}),
      ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
      ...buildPersonalDetailsUpdate(body),
      createdAt: now,
      updatedAt: now,
    }, departmentIndex);
    await reserveEmployeeId(db, collegeId, employeeId, owner);
    try {
      await docRef.set(record);
    } catch (writeErr) {
      await releaseEmployeeId(db, collegeId, employeeId, owner);
      throw writeErr;
    }
    // The record exists now: the cached list of display names is out of date.
    expireDisplayNames(collegeId);

    // Someone adopted onto the roster teaches, so their primary role becomes
    // faculty (any seats they hold stay as they are) and they are filed under
    // this department. They pick the new role up at next sign-in.
    if (!isThisDepartmentsHod) {
      await db.collection("colleges").doc(collegeId).collection("users").doc(linkUid).update({
        role: "PANEL_MEMBER", department, updatedAt: now,
      });
      await db.collection("systemUsers").doc(linkUid).set({ role: "PANEL_MEMBER" }, { merge: true });
      forgetHeldRoles(collegeId, linkUid);
    }

    const actor = await actorOf(db, collegeId, session.uid);
    await writeAuditLog(db, collegeId, {
      action: "FACULTY_CREATED", performedBy: session.uid, performedByName: actor.name,
      targetId: docRef.id, details: { name: body.legalName, employeeId, department, linkedLogin: true },
    });

    const warnings = await mobileWarnings(db, collegeId, mobileNoFromBody(body), docRef.id);
    return NextResponse.json({ id: docRef.id, ...(warnings.length > 0 ? { warnings } : {}) }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (isEmployeeIdReserved(err)) {
      return NextResponse.json({ error: employeeIdTakenMessage({ taken: true, heldBy: err.heldBy }) }, { status: 409 });
    }
    console.error("[college/faculty/link-hod POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
