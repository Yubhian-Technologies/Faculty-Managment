export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { canHodManageFacultyDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { canRoleResetStaffPassword } from "@/lib/supportingStaff/roleCategory";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";

// College Office (any group) or the HOD (Department staff of their own departments) sets a new password for a
// Supporting Staff login, and signs that person out everywhere. Only a plain COLLEGE_STAFF login holding no role seat:
// resetting anything higher would hand the caller that account.

const NOT_FOUND = "Staff record not found. It may have been deleted.";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { password?: unknown };
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 8 || password.length > 128) {
      return NextResponse.json({ error: "Enter a password of 8 to 128 characters." }, { status: 400 });
    }

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const snap = await college.collection("supportingStaff").doc(id).get();
    const staff = snap.data() as
      | { userUid?: string; legalName?: string; nameAsPerPan?: string; staffGroup?: string; staffCategory?: string; department?: string }
      | undefined;
    if (!staff || !canRoleResetStaffPassword(session.role, staff)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    }
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!staff.department || !canHodManageFacultyDepartment(scope, staff.department)) {
        return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      }
    }
    const uid = staff.userUid;
    if (!uid) {
      return NextResponse.json({ error: "This staff member has no login. Use Create Login first." }, { status: 409 });
    }

    const userRef = college.collection("users").doc(uid);
    const [userSnap, systemSnap, seats] = await Promise.all([
      userRef.get(),
      db.collection("systemUsers").doc(uid).get(),
      college.collection("roleSeats").where("holderUid", "==", uid).get(),
    ]);
    const plainStaff =
      userSnap.data()?.role === "COLLEGE_STAFF" &&
      (!systemSnap.exists || systemSnap.data()?.role === "COLLEGE_STAFF") &&
      seats.docs.every((d) => d.data().isActive === false);
    if (!plainStaff) {
      return NextResponse.json(
        { error: "Unable to reset the password. This login has another role; ask the Webmaster to reset it." },
        { status: 403 },
      );
    }

    const auth = await getAdminAuth();
    await auth.updateUser(uid, { password });
    // Signed out everywhere (lib/auth/liveRoles.ts refuses older sessions). +1: same-second tokens count as older.
    await userRef.update({ sessionsValidAfter: Math.floor(Date.now() / 1000) + 1, updatedAt: new Date() });
    await auth.revokeRefreshTokens(uid).catch((e) => console.error("[supporting-staff/reset-password] revoke", e));

    const actor = await actorOf(db, session.collegeId, session.uid, session.email).catch(() => ({ name: "Unknown" }));
    await writeAuditLogSafe(db, session.collegeId, {
      action: "USER_PASSWORD_RESET", performedBy: session.uid, performedByName: actor.name, targetId: uid,
      details: { targetRole: "COLLEGE_STAFF", targetName: supportingStaffDisplayName(staff) },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[supporting-staff/[id]/reset-password POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
