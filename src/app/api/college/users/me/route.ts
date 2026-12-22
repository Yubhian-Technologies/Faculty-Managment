export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { formatNameWithTitle } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import { withLegacyPersonalKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { FieldValue } from "firebase-admin/firestore";
import { changesFacultyLoginEmail, COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE } from "@/lib/faculty/changeCollegeEmail";
import { setLinkedFacultyPhoto } from "@/lib/faculty/syncFacultyPhoto";
import { hasLinkedFacultyRecord, singleSourceBlockFor } from "@/lib/faculty/singleSource";
import { facultySingleSourceOn } from "@/lib/faculty/singleSourceSwitch";

// Fields a Principal/VP must never set about themselves via self-service edit -
// salary/CTC belongs to the Accounts/Finance payroll domain, not a self-editable profile.
const FINANCIAL_ACADEMIC_KEYS = ["monthlySalary", "grossAnnualCTC", "incrementsAwarded", "fundingConsultancyRevenueGeneration"];
// Researcher IDs go through R&D verification (POST /api/college/research-profile)
// instead - stripped here so a direct PATCH can't set them unverified.
const RESEARCH_PROFILE_KEYS = ["orcidId", "scopusAuthorId", "researcherId", "googleScholarId", "irinsProfile"];

export async function PATCH(request: Request) {
  try {
    // Self-service only - the target uid always comes from the verified session,
    // never from the request body, mirroring me/photo/route.ts.
    const session = await requireCollegeMember(
      "PRINCIPAL", "VICE_PRINCIPAL", "HOD",
      "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACADEMICS", "IQAC_COORDINATOR",
      "T_AND_P", "R_AND_D", "PLACEMENT_DEPT", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS"
    );

    const body = (await readJsonBody(request)) as Partial<{
      name: string;
      email: string;
      collegeEmail: string;
      employeeId: string;
      phone: string;
      academicProfile: Record<string, unknown>;
      profilePhotoUrl: string;
    }> & PersonalDetailsInput;

    // Only reject clearly external URLs - path-pattern enforcement is done by
    // the upload route, so here we just need to block arbitrary external hosts.
    if (
      body.profilePhotoUrl !== undefined &&
      body.profilePhotoUrl !== "" &&
      !body.profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/")
    ) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    const db = getAdminDb();
    const userRef = db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid);
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      return NextResponse.json({ error: "User not found. The account may have been deleted." }, { status: 404 });
    }

    // A faculty member's login email is changed by the College Office only (lib/faculty/changeCollegeEmail.ts).
    if ((userSnap.data() as { role?: string } | undefined)?.role === "PANEL_MEMBER" && changesFacultyLoginEmail(userSnap.data() ?? {}, { email: body.email })) {
      return NextResponse.json({ error: COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE, code: "COLLEGE_EMAIL_MANAGED_BY_OFFICE" }, { status: 409 });
    }

    // Single source of truth (switch-gated, no-op elsewhere): a person who has a Faculty record keeps their
    // profile there. Principal/VP are excluded - their own profile pages read and write this login doc, so
    // there is no second copy to disagree with.
    if (
      session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL" && session.roles?.includes("PANEL_MEMBER") &&
      (await facultySingleSourceOn(db, session.collegeId))
    ) {
      const block = singleSourceBlockFor(body, userSnap.data() ?? {});
      if (block && (await hasLinkedFacultyRecord(db, session.collegeId, session.uid))) {
        return NextResponse.json({ error: block.message, code: "FACULTY_RECORD_IS_SOURCE", fields: block.fields }, { status: block.status });
      }
    }

    const now = new Date();
    const updates: Record<string, unknown> = { updatedAt: now, ...buildPersonalDetailsUpdate(body) };

    if (body.name !== undefined && body.name.trim()) updates.name = formatNameWithTitle(body.name); // Name-case standard
    if (body.email !== undefined && body.email.trim()) updates.email = body.email.trim();
    // Only Principal/VP self-assign these - every other role gets them set by admin/HR
    if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
      if (body.collegeEmail !== undefined) updates.collegeEmail = body.collegeEmail;
      if (body.employeeId !== undefined) updates.employeeId = body.employeeId;
    }
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.academicProfile !== undefined) {
      const degreeErr = degreeTypeError(body.academicProfile);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
      const academicProfile = { ...normalizeAcademicProfile(body.academicProfile) };
      for (const key of FINANCIAL_ACADEMIC_KEYS) delete academicProfile[key];
      for (const key of RESEARCH_PROFILE_KEYS) delete academicProfile[key];
      updates.academicProfile = academicProfile;
    }
    if (body.profilePhotoUrl !== undefined) updates.profilePhotoUrl = body.profilePhotoUrl;

    // The photo belongs to the faculty record (source of truth) - written first, then the mirror below.
    if (body.profilePhotoUrl !== undefined) await setLinkedFacultyPhoto(db, session.collegeId, session.uid, body.profilePhotoUrl);

    // Drop the old-named twin of any personal key written above on a not-yet-migrated doc.
    await userRef.update(withLegacyPersonalKeysDeleted(updates, FieldValue.delete()));

    if ((body.name !== undefined && body.name.trim()) || body.profilePhotoUrl !== undefined) {
      await db.collection("systemUsers").doc(session.uid).set(
        {
          ...(body.name !== undefined && body.name.trim() ? { name: formatNameWithTitle(body.name) } : {}),
          ...(body.profilePhotoUrl !== undefined ? { profilePhotoUrl: body.profilePhotoUrl } : {}),
        },
        { merge: true }
      );
    }

    const actorName = (userSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    await writeAuditLogSafe(db, session.collegeId, { action: "USER_UPDATED", performedBy: session.uid, performedByName: actorName, targetId: session.uid, details: { role: session.role, self: true } });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/users/me PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
