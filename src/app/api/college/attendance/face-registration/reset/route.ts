export const dynamic = "force-dynamic";

import { removeAllPasskeys } from "@/lib/attendance/passkeys";
import { noticeRegistration } from "@/lib/attendance/registrationNotice";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { unitLabelForHeadRole, isCollegeStaffUnitHead, COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { resolveOwnDocRef } from "@/lib/attendance/faceRegistry";
import { canRoleAccessStaff } from "@/lib/supportingStaff/roleCategory";

// Sends someone back to "not registered" for facial attendance so their next
// visit to My Attendance shows the exact same Register prompt/capture flow as
// first-time registration — clears only the stored embedding, never the
// underlying record. This route never captures a face itself; the actual
// re-registration still happens entirely on that person's own device via the
// unchanged existing flow (see /api/college/attendance/face-registration
// POST, which their next registration overwrites this same field with —
// never a duplicate record).
//
// Two escalation tiers reset each other, mirroring the org hierarchy:
//   - HOD resets a same-department Faculty member (facultyMembers doc), or a
//     Department Supporting Staff member of their department ({ staffId }).
//   - PRINCIPAL/VICE_PRINCIPAL (equal authority - see manual/route.ts's
//     identical treatment of the two) resets an HOD or the other of
//     Principal/Vice Principal in their own college (users/{uid} doc —
//     HOD/Principal/VP have no FacultyMember record).
// Management resetting Principal is a separate route (Management's session
// isn't scoped to one college) — see
// /api/management/colleges/[collegeId]/principal-attendance/reset.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    if (isCollegeStaffUnitHead(session.role)) {
      // Unit head - resets a COLLEGE_STAFF member belonging to their own
      // unit (same department-string link as manual/route.ts and
      // attendance/route.ts).
      const body = (await readJsonBody(request)) as { uid?: string };
      const uid = body.uid;
      if (!uid) {
        return NextResponse.json({ error: "Staff member is required" }, { status: 400 });
      }
      const targetSnap = await collegeRef.collection("users").doc(uid).get();
      if (!targetSnap.exists) {
        return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
      }
      const target = targetSnap.data() as { role?: string; department?: string };
      if (target.role !== "COLLEGE_STAFF" || target.department !== unitLabelForHeadRole(session.role)) {
        return NextResponse.json({ error: "You can only reset face registration for staff in your unit" }, { status: 403 });
      }
      await targetSnap.ref.update({
        faceEmbedding: FieldValue.delete(),
        faceEmbeddingSamples: FieldValue.delete(),
        faceRegisteredAt: FieldValue.delete(),
      });
      // Registered phones (passkey check-in) are reset with the face.
      await removeAllPasskeys(db, session.collegeId, uid);
      await noticeRegistration(db, session.collegeId, { event: "RESET", personUid: uid, actorUid: session.uid });
      return NextResponse.json({ ok: true });
    }

    if (session.role !== "HOD") {
      const body = (await readJsonBody(request)) as { uid?: string };
      const uid = body.uid;
      if (!uid) {
        return NextResponse.json({ error: "Staff member is required" }, { status: 400 });
      }

      const targetSnap = await collegeRef.collection("users").doc(uid).get();
      if (!targetSnap.exists) {
        return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
      }
      const target = targetSnap.data() as { role?: string };
      // Principal, Vice Principal, College Admin, and Director (equal authority -
      // College Admin/Director mirror Principal's authority end-to-end, see
      // UserRole's own doc-comment; their sessions normalize to "PRINCIPAL" but
      // their own target docs keep the real "COLLEGE_ADMIN"/"DIRECTOR" role)
      // reset each other symmetrically, plus any of them can reset an HOD or a
      // unit head - mirrors manual/route.ts's identical PRINCIPAL/VICE_PRINCIPAL
      // treatment there.
      const validTargetRoles = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR", "HOD", ...COLLEGE_STAFF_UNIT_HEAD_ROLES];
      if (!target.role || !validTargetRoles.includes(target.role)) {
        return NextResponse.json(
          { error: "You can only reset face registration for an HOD, a unit head, or the Principal/Vice Principal" },
          { status: 403 }
        );
      }

      await targetSnap.ref.update({
        faceEmbedding: FieldValue.delete(),
        faceEmbeddingSamples: FieldValue.delete(),
        faceRegisteredAt: FieldValue.delete(),
      });
      await removeAllPasskeys(db, session.collegeId, uid);
      await noticeRegistration(db, session.collegeId, { event: "RESET", personUid: uid, actorUid: session.uid });

      return NextResponse.json({ ok: true });
    }

    const body = (await readJsonBody(request)) as { facultyId?: string; staffId?: string };

    if (body.staffId) {
      const staffSnap = await collegeRef.collection("supportingStaff").doc(body.staffId).get();
      const staff = staffSnap.data() as { department?: string; userUid?: string; staffGroup?: string } | undefined;
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      // Someone else's staff (another department, or College / Admin group) reads as not found, like the record itself.
      if (!staff || !canRoleAccessStaff("HOD", staff) || !canHodManageFacultyDepartment(scope, staff.department ?? "")) {
        return NextResponse.json({ error: "Staff record not found. It may have been deleted." }, { status: 404 });
      }
      if (!staff.userUid) {
        return NextResponse.json({ error: "This staff member has no login account yet" }, { status: 400 });
      }
      // Their registration is on their user document (or their faculty record, when the login has one).
      await (await resolveOwnDocRef(db, session.collegeId, staff.userUid)).update({
        faceEmbedding: FieldValue.delete(),
        faceEmbeddingSamples: FieldValue.delete(),
        faceRegisteredAt: FieldValue.delete(),
      });
      await removeAllPasskeys(db, session.collegeId, staff.userUid);
      await noticeRegistration(db, session.collegeId, { event: "RESET", personUid: staff.userUid, actorUid: session.uid });
      return NextResponse.json({ ok: true });
    }

    const facultyId = body.facultyId;
    if (!facultyId) {
      return NextResponse.json({ error: "Faculty is required" }, { status: 400 });
    }

    const targetSnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
    if (!targetSnap.exists) {
      return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
    }
    const target = targetSnap.data() as { department?: string; userUid?: string };

    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    if (!canHodManageFacultyDepartment(scope, target.department ?? "")) {
      return NextResponse.json(
        { error: "You can only reset face registration for faculty in your department" },
        { status: 403 }
      );
    }
    if (!target.userUid) {
      return NextResponse.json({ error: "This faculty member has no login account yet" }, { status: 400 });
    }

    await targetSnap.ref.update({
      faceEmbedding: FieldValue.delete(),
      faceEmbeddingSamples: FieldValue.delete(),
      faceRegisteredAt: FieldValue.delete(),
    });
    await removeAllPasskeys(db, session.collegeId, target.userUid);
    await noticeRegistration(db, session.collegeId, { event: "RESET", personUid: target.userUid, actorUid: session.uid });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/face-registration/reset POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
