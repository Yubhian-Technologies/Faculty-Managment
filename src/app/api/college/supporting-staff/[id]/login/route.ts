export const dynamic = "force-dynamic";

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { withAuthUser } from "@/lib/firebase/withAuthUser";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { SUPPORTING_STAFF_ROLE_CATEGORY } from "@/lib/supportingStaff/roleCategory";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { migrateSupportingStaffDoc } from "@/lib/faculty/fieldRenames";
import { isStaffMobileTaken, reserveStaffMobile } from "@/lib/supportingStaff/staffMobile";
import { isValidStaffMobile, normalizeStaffMobile, staffLoginEmailFor } from "@/lib/supportingStaff/staffLoginIdentity";
import { EMAIL_REGEX } from "@/lib/validations";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS } from "@/types";
import type { SupportingStaffCategory, SupportingStaffDesignation } from "@/types";

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

// Same "create the login after the record already exists" flow as
// /api/college/faculty/[id]/login. Both the single "Add Staff" form
// (POST /api/college/supporting-staff) and the bulk CSV import
// (supporting-staff/import/route.ts) now create a Firebase Auth account and
// userUid up front for every record - the import's own Login Password column
// became mandatory after this route was first written, so a fresh
// CSV-imported row no longer arrives without one. This endpoint (and the
// "Create Login" page that calls it) is still needed for a staff record that
// predates that change, or any other record that otherwise ended up with a
// staffCategory-appropriate profile but no linked login.

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD", "LIBRARY");
    const { id } = await params;

    const body = (await readJsonBody(request)) as { email?: string; password?: string };
    const password = typeof body.password === "string" ? body.password : "";
    // College Email is optional: without one the staff member signs in with their Mobile No (or Employee ID) and the
    // login gets a synthetic sign-in address (staffLoginIdentity.ts).
    const typedEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

    if (password.length < 8 || password.length > 128) {
      return NextResponse.json({ error: "Password (min 8 characters) is required" }, { status: 400 });
    }
    if (typedEmail && !EMAIL_REGEX.test(typedEmail)) {
      return NextResponse.json({ error: "Enter a valid College Email, or leave it blank." }, { status: 400 });
    }

    const db = getAdminDb();
    const ref = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("supportingStaff")
      .doc(id);

    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Staff record not found. It may have been deleted." }, { status: 404 });
    }

    const data = migrateSupportingStaffDoc(snap.data() ?? {}) as {
      userUid?: string; nameAsPerPan?: string; mobileNo?: string; collegeEmail?: string; legalName?: string; department?: string; profilePhotoUrl?: string;
      staffCategory?: SupportingStaffCategory; designation?: SupportingStaffDesignation;
      otherDesignationTitle?: string;
    };

    const requiredCategory = SUPPORTING_STAFF_ROLE_CATEGORY[session.role];
    if (requiredCategory && data.staffCategory !== requiredCategory) {
      return NextResponse.json({ error: "Staff record not found. It may have been deleted." }, { status: 404 });
    }
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodManageFacultyDepartment(scope, data.department ?? "")) {
        return NextResponse.json({ error: "Staff record not found. It may have been deleted." }, { status: 404 });
      }
    }
    if (session.role === "LIBRARY" && data.department !== unitLabelForHeadRole("LIBRARY")) {
      return NextResponse.json({ error: "Staff record not found. It may have been deleted." }, { status: 404 });
    }

    if (data.userUid) {
      return NextResponse.json(
        { error: "This staff member already has a login account" },
        { status: 409 }
      );
    }

    // Mobile No is the sign-in username: the record must hold a valid one, and it must be this record's alone
    // (claimed now - a clash refuses before any login is made). Unique across all staff of all colleges.
    const mobileNo = normalizeStaffMobile(data.mobileNo);
    if (!isValidStaffMobile(mobileNo)) {
      return NextResponse.json(
        { error: "This staff member has no valid Mobile No (10 digits, starting with 6, 7, 8 or 9). Edit the record and add it first - it is their sign-in username." },
        { status: 400 }
      );
    }
    await reserveStaffMobile(db, session.collegeId, mobileNo, id);

    // The College Email typed here, else the one already on the record, else a synthetic sign-in address.
    const recordEmail = String(data.collegeEmail ?? "").trim().toLowerCase();
    const email = typedEmail || recordEmail || staffLoginEmailFor(id);
    const setsCollegeEmail = !!typedEmail && typedEmail !== recordEmail;

    // Full Name (as per SSC) takes precedence over Name (as per PAN) for the
    // login's display name - same precedence as record creation (finalName
    // in supporting-staff POST/import) and supportingStaffDisplayName().
    const name = data.legalName?.trim() || data.nameAsPerPan?.trim() || "";
    const department = data.department ?? "";
    const profilePhotoUrl = data.profilePhotoUrl;
    const designation =
      data.designation === "OTHER" && data.otherDesignationTitle
        ? data.otherDesignationTitle
        : designationLabel(data.designation ?? "OTHER");

    // The login and its documents are one unit (withAuthUser) - see the faculty
    // login route; a failure removes the Auth user again instead of orphaning it.
    const now = new Date();
    const uid = await withAuthUser({ email, password, displayName: name, db }, async (newUid) => {
      const batch = db.batch();
      batch.set(db.collection("colleges").doc(session.collegeId).collection("users").doc(newUid), {
        uid: newUid,
        collegeId: session.collegeId,
        name,
        email,
        role: "COLLEGE_STAFF",
        designation,
        ...(department ? { department } : {}),
        ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(db.collection("systemUsers").doc(newUid), {
        uid: newUid,
        role: "COLLEGE_STAFF",
        collegeId: session.collegeId,
        email,
        name,
        ...(profilePhotoUrl ? { profilePhotoUrl } : {}),
      });
      batch.update(ref, {
        userUid: newUid,
        // The record keeps its College Email in step with the login it now has (blank stays blank).
        ...(setsCollegeEmail ? { collegeEmail: email } : {}),
        ...(data.mobileNo !== mobileNo ? { mobileNo } : {}),
        updatedAt: now,
      });
      await batch.commit();
      return newUid;
    });

    return NextResponse.json({ uid }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (isStaffMobileTaken(err)) {
      return NextResponse.json({ error: err.userMessage, code: "STAFF_MOBILE_TAKEN" }, { status: 409 });
    }
    if (err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[supporting-staff/[id]/login POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
