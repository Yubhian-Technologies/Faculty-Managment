export const dynamic = "force-dynamic";

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { changesFacultyLoginEmail, COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE } from "@/lib/faculty/changeCollegeEmail";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { migrateUserDoc, migrateFacultyDoc, migrateSupportingStaffDoc } from "@/lib/faculty/fieldRenames";
import { mergeFacultyWithLogin } from "@/lib/faculty/singleSource";
import { facultySingleSourceOn } from "@/lib/faculty/singleSourceSwitch";
import { withLegacyPersonalKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { FieldValue } from "firebase-admin/firestore";
import type { UserRole } from "@/types";
import { requirePasswordConfirm } from "@/lib/auth/passwordConfirm";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    await requireSuperAdmin();

    const { uid } = await params;
    const { searchParams } = new URL(request.url);
    const db = getAdminDb();

    // Fall back to the systemUsers pointer when the caller doesn't already know
    // collegeId (e.g. deep-linking straight into a module view/edit page) -
    // mirrors the same fallback DELETE already uses below.
    let collegeId = searchParams.get("collegeId") ?? "";
    if (!collegeId) {
      const sysSnap = await db.collection("systemUsers").doc(uid).get();
      collegeId = (sysSnap.data() as { collegeId?: string } | undefined)?.collegeId ?? "";
    }
    if (!collegeId) {
      return NextResponse.json({ error: "Select a college." }, { status: 400 });
    }

    const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "User not found. The account may have been deleted." }, { status: 404 });
    }

    const user = { uid: snap.id, ...migrateUserDoc(snap.data() ?? {}) } as Record<string, unknown> & { role?: string };

    // PANEL_MEMBER (Faculty) / COLLEGE_STAFF login docs only ever store a thin
    // subset (name/email/role/department/isActive) - their real profile
    // (designation, qualifications, experience, ...) lives on the linked
    // facultyMembers/supportingStaff record. Same merge as the list route
    // (api/admin/users GET), needed here so the Super-Admin read-only faculty
    // profile view (super-admin/users/[uid]) has real data to show, not an
    // almost-empty module hub.
    let linkedCollection: string | null = null;
    if (user.role === "PANEL_MEMBER") linkedCollection = "facultyMembers";
    else if (user.role === "COLLEGE_STAFF") linkedCollection = "supportingStaff";
    if (linkedCollection) {
      const linkedSnap = await db.collection("colleges").doc(collegeId).collection(linkedCollection)
        .where("userUid", "==", uid).limit(1).get();
      if (!linkedSnap.empty) {
        const linkedData = linkedSnap.docs[0].data();
        if (linkedCollection === "facultyMembers") {
          return NextResponse.json({ user: { ...mergeFacultyWithLogin(migrateFacultyDoc(linkedData), user, await facultySingleSourceOn(db, collegeId)), recordId: linkedSnap.docs[0].id } });
        }
        return NextResponse.json({ user: { ...migrateSupportingStaffDoc(linkedData), ...user, recordId: linkedSnap.docs[0].id } });
      }
    }

    return NextResponse.json({ user });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[admin/users/[uid] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    await requireSuperAdmin();

    const { uid } = await params;
    const body = (await readJsonBody(request)) as {
      collegeId?: string;
      role?: UserRole;
      isActive?: boolean;
      department?: string;
      name?: string;
      email?: string;
      collegeEmail?: string;
      employeeId?: string;
      phone?: string;
      academicProfile?: Record<string, unknown>;
      newPassword?: string;
      locationId?: string;
    } & PersonalDetailsInput;

    const { role, isActive, department, name, email, collegeEmail, employeeId, phone, academicProfile, newPassword } = body;

    if (newPassword !== undefined && newPassword.length < 6) {
      return NextResponse.json({ error: "The password must be at least 6 characters." }, { status: 400 });
    }

    const db = getAdminDb();

    // A password-only reset works for EVERY login Super Admin manages - college,
    // location (Administration, HR ...) and system-wide - so it doesn't need the
    // collegeId the profile edits below do. Firebase Auth holds the password.
    const passwordOnly = newPassword !== undefined && Object.keys(body).every((k) => ["newPassword", "collegeId", "locationId"].includes(k));
    if (passwordOnly) {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      await auth.updateUser(uid, { password: newPassword });
      let auditCollege = body.collegeId ?? "";
      if (!auditCollege) auditCollege = ((await db.collection("systemUsers").doc(uid).get()).data() as { collegeId?: string } | undefined)?.collegeId ?? "";
      if (auditCollege) {
        await writeAuditLogSafe(db, auditCollege, { action: "USER_PASSWORD_RESET", performedBy: "SUPER_ADMIN", performedByName: "Super Admin", targetId: uid, details: {} });
      } else {
        // Location / system-wide logins have no college audit log.
        await db.collection("systemAuditLogs").add({ action: "USER_PASSWORD_RESET", performedBy: "SUPER_ADMIN", performedByName: "Super Admin", targetId: uid, details: { locationId: body.locationId ?? null }, timestamp: new Date() }).catch(() => undefined);
      }
      return NextResponse.json({ ok: true });
    }

    // Same systemUsers fallback as GET - module edit pages don't carry collegeId
    // through every link, only the initial list view does.
    let collegeId = body.collegeId ?? "";
    if (!collegeId) {
      const sysSnap = await db.collection("systemUsers").doc(uid).get();
      collegeId = (sysSnap.data() as { collegeId?: string } | undefined)?.collegeId ?? "";
    }
    if (!collegeId) {
      return NextResponse.json({ error: "Select a college." }, { status: 400 });
    }

    // A faculty member's login email is changed by the College Office only (lib/faculty/changeCollegeEmail.ts) - this
    // editor wrote users.collegeEmail without touching Firebase Auth or the Faculty record.
    if (email !== undefined || collegeEmail !== undefined) {
      const stored = (await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get()).data() as { role?: string; email?: string; collegeEmail?: string } | undefined;
      if (stored?.role === "PANEL_MEMBER" && changesFacultyLoginEmail(stored, { email, collegeEmail })) {
        return NextResponse.json({ error: COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE, code: "COLLEGE_EMAIL_MANAGED_BY_OFFICE" }, { status: 409 });
      }
    }

    // Reset Password only ever sends { collegeId, newPassword } - this was
    // previously silently dropped (not in this destructure at all), so the
    // dialog showed "Password reset" while the Auth password
    // never actually changed. Firebase Auth is the actual credential store;
    // nothing in `colleges/{id}/users` needs updating for a password change.
    if (newPassword !== undefined) {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      await auth.updateUser(uid, { password: newPassword });

      await writeAuditLogSafe(db, collegeId, { action: "USER_PASSWORD_RESET", performedBy: "SUPER_ADMIN", performedByName: "Super Admin", targetId: uid, details: {} });
    }
    const updates: Record<string, unknown> = { updatedAt: new Date(), ...buildPersonalDetailsUpdate(body) };

    if (role !== undefined) updates.role = role;
    if (isActive !== undefined) updates.isActive = isActive;
    if (department !== undefined) updates.department = department;
    if (name !== undefined && name.trim()) updates.name = name.trim();
    if (email !== undefined && email.trim()) updates.email = email.trim();
    if (collegeEmail !== undefined) updates.collegeEmail = collegeEmail;
    if (employeeId !== undefined) updates.employeeId = employeeId;
    if (phone !== undefined) updates.phone = phone;
    if (academicProfile !== undefined) updates.academicProfile = normalizeAcademicProfile(academicProfile);

    await db
      .collection("colleges")
      .doc(collegeId)
      .collection("users")
      .doc(uid)
      // Drop the old-named twin of any personal key written above on a not-yet-migrated doc.
      .set(withLegacyPersonalKeysDeleted(updates, FieldValue.delete()), { merge: true });

    // Keep systemUsers in sync for session-role resolution
    const systemUpdates: Record<string, unknown> = {};
    if (role !== undefined) systemUpdates.role = role;
    if (isActive !== undefined) systemUpdates.isActive = isActive;
    if (name !== undefined && name.trim()) systemUpdates.name = name.trim();
    if (Object.keys(systemUpdates).length > 0) {
      await db.collection("systemUsers").doc(uid).set(systemUpdates, { merge: true });
    }

    // Best-effort: the Firestore writes above are what the app enforces live
    // (see liveRoles.ts's short-TTL re-check) - this additionally stops the
    // old login/token from being used, mirroring lib/roles/seats.ts's
    // retireAccount so a role change or deactivation can't be worked around
    // by holding onto an already-issued Firebase ID token/refresh token.
    if (role !== undefined || isActive !== undefined) {
      try {
        const { getAdminAuth } = await import("@/lib/firebase/admin");
        const auth = await getAdminAuth();
        if (isActive === false) await auth.updateUser(uid, { disabled: true });
        else if (isActive === true) await auth.updateUser(uid, { disabled: false });
        if (role !== undefined) await auth.setCustomUserClaims(uid, { role, collegeId });
        await auth.revokeRefreshTokens(uid);
      } catch { /* non-fatal */ }
    }

    const action =
      isActive === false ? "USER_DEACTIVATED" : isActive === true ? "USER_REACTIVATED" : "USER_UPDATED";

    await writeAuditLogSafe(db, collegeId, { action: action, performedBy: "SUPER_ADMIN", performedByName: "Super Admin", targetId: uid, details: {
        ...(role !== undefined && { role }),
        ...(isActive !== undefined && { isActive }),
        ...(department !== undefined && { department }),
        ...(name !== undefined && { name }),
      } });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[admin/users/[uid] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    const session = await requireSuperAdmin();
    // A critical delete: the person's own password again (lib/auth/passwordConfirm.ts).
    const passwordRefused = await requirePasswordConfirm(request, session.uid);
    if (passwordRefused) return passwordRefused;

    const { uid } = await params;
    const db = getAdminDb();

    // Prefer the collegeId the caller already knows (e.g. from the scoped list
    // it fetched the user from) - systemUsers can be missing/stale for users
    // created outside the normal creation flow, which previously left the
    // college-scoped user doc undeleted while still reporting success.
    const { searchParams } = new URL(request.url);
    const explicitCollegeId = searchParams.get("collegeId") ?? "";

    const sysSnap = await db.collection("systemUsers").doc(uid).get();
    const sysData = sysSnap.data() as { collegeId?: string; email?: string } | undefined;
    const collegeId = explicitCollegeId || sysData?.collegeId || "";
    const userEmail = sysData?.email ?? "";

    // Delete from Firestore first (always succeeds)
    if (collegeId) {
      await db.collection("colleges").doc(collegeId).collection("users").doc(uid).delete();

      // Clean up this uid's own notifications too - left behind otherwise as
      // dead data. Harmless on its own (a deleted uid is never reissued by
      // Firebase Auth to a new signup), but worth not leaving orphaned.
      const notifSnap = await db.collection("colleges").doc(collegeId).collection("notifications")
        .where("toUid", "==", uid).get();
      if (!notifSnap.empty) {
        const batch = db.batch();
        notifSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    await db.collection("systemUsers").doc(uid).delete();

    // Best-effort: delete from Firebase Auth via Admin SDK
    // If it fails we still return success - the user is deactivated in Firestore
    try {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      await auth.deleteUser(uid);
    } catch (authErr) {
      console.warn("[admin/users/[uid] DELETE] Auth deletion failed (non-fatal):", authErr);
    }

    if (collegeId) {
      await writeAuditLogSafe(db, collegeId, { action: "USER_DELETED", performedBy: "SUPER_ADMIN", performedByName: "Super Admin", targetId: uid, details: { email: userEmail } });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[admin/users/[uid] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
