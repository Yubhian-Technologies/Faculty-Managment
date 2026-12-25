export const dynamic = "force-dynamic";

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { formatNameWithTitle } from "@/lib/names/personName";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember, isDepartmentOffice } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { syncDepartmentHod, getHodDepartmentScope, canHodEditDepartment } from "@/lib/departments/scope";
import { MANAGEABLE_STAFF_ROLES } from "@/types";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import { migrateUserDoc, migrateFacultyDoc, migrateSupportingStaffDoc } from "@/lib/faculty/fieldRenames";
import { withLegacyPersonalKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { assignSeat } from "@/lib/roles/seats";
import { changesFacultyLoginEmail, COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE } from "@/lib/faculty/changeCollegeEmail";
import { setLinkedFacultyPhoto } from "@/lib/faculty/syncFacultyPhoto";
import { hasLinkedFacultyRecord, mergeFacultyWithLogin, singleSourceBlockFor } from "@/lib/faculty/singleSource";
import { facultySingleSourceOn } from "@/lib/faculty/singleSourceSwitch";
import type { UserRole } from "@/types";

async function loadTargetInScope(
  db: FirebaseFirestore.Firestore,
  // realRole is needed to tell a Department Office head apart from the HOD they
  // report to - their `role` reads "HOD" for everything else (see the
  // normalization in api/auth/session).
  session: { collegeId: string; role: string; uid: string; realRole?: string },
  uid: string
) {
  const targetSnap = await db
    .collection("colleges")
    .doc(session.collegeId)
    .collection("users")
    .doc(uid)
    .get();

  if (!targetSnap.exists) return { targetSnap: null, error: "User not found. The account may have been deleted." as const, status: 404 };

  const target = targetSnap.data() as { role: string; department?: string };

  if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
    // Matches CREATABLE_ROLES in principal/staff/new/page.tsx - every role a
    // Principal/VP can create here, they can also view/edit/deactivate.
    // DEPARTMENT_OFFICE is the exception to that symmetry: only an HOD APPOINTS
    // one (see users POST), but the Principal still oversees them like any other
    // college staff, so they're listed on the Staff page and must be viewable
    // and deactivatable from it - otherwise that row renders dead buttons.
    if (!MANAGEABLE_STAFF_ROLES.includes(target.role as UserRole)) {
      return { targetSnap: null, error: "Cannot access this user", status: 403 };
    }
  } else if (session.role === "HOD") {
    // A Department Office head is the HOD's own appointee for their department,
    // so the HOD manages them here (deactivate = remove from the post). The
    // office head is fenced out of it: their session also reads "HOD", so
    // without this check they could deactivate themselves or a peer.
    if (target.role === "DEPARTMENT_OFFICE") {
      if (isDepartmentOffice(session)) {
        return { targetSnap: null, error: "Only the Head of Department can manage the Department Office head", status: 403 };
      }
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodEditDepartment(scope, target.department ?? "")) {
        return { targetSnap: null, error: "That Department Office head is not in your department", status: 403 };
      }
      return { targetSnap, error: null, status: 200 };
    }
    if (target.role !== "PANEL_MEMBER" && target.role !== "CLASS_LEADER") {
      return { targetSnap: null, error: "HOD can only manage Panel Members and Class Leaders", status: 403 };
    }
    if (target.role === "CLASS_LEADER") {
      // Class Leader logins are bound to a Section (see users POST), not a
      // flat department name match - a Section can belong to a sub-department,
      // so this needs the same sub-department-aware check the creation path
      // uses (canHodEditDepartment), not the simple equality below.
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodEditDepartment(scope, target.department ?? "")) {
        return { targetSnap: null, error: "Can only manage Class Leaders in your department", status: 403 };
      }
    } else {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (scope.ownDepartmentNames.length > 0 && !scope.ownDepartmentNames.includes(target.department ?? "")) {
        return { targetSnap: null, error: "Can only manage faculty in your department", status: 403 };
      }
    }
  } else if (session.role === "COLLEGE_OFFICE") {
    if (target.role !== "CLASS_LEADER") {
      return { targetSnap: null, error: "College Office can only manage Class Leaders", status: 403 };
    }
  }

  return { targetSnap, error: null, status: 200 };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE");
    const { uid } = await params;
    const db = getAdminDb();

    const { targetSnap, error, status } = await loadTargetInScope(db, session, uid);
    if (!targetSnap) return NextResponse.json({ error }, { status });

    const user = { uid: targetSnap.id, ...migrateUserDoc(targetSnap.data() ?? {}) } as Record<string, unknown> & { role?: string };

    // An HOD/Department Office/Panel Member login's own `users` doc only ever
    // stores a thin subset (name/email/department/isActive) - their real
    // profile (College Email, Date of Joining, Total/Internal Experience,
    // Academic Qualification, ...) lives on a linked facultyMembers record
    // instead, when one exists (see lib/faculty/link-hod for how an HOD gets
    // one). Without this merge, viewing the SAME person through this page
    // (Principal/HOD/College Office's "Staff" list) showed a near-empty
    // profile even though their Faculty record - reachable via a different
    // role's page - was fully filled in. Same merge Super Admin's own user
    // view already does (api/admin/users/[uid]), just not previously applied
    // here. A College Staff login merges its supportingStaff record the same
    // way. No-op (empty query result) for anyone with no linked record.
    let linkedCollection: "facultyMembers" | "supportingStaff" | null = null;
    if (user.role === "HOD" || user.role === "DEPARTMENT_OFFICE" || user.role === "PANEL_MEMBER") linkedCollection = "facultyMembers";
    else if (user.role === "COLLEGE_STAFF") linkedCollection = "supportingStaff";

    if (linkedCollection) {
      const linkedSnap = await db.collection("colleges").doc(session.collegeId).collection(linkedCollection)
        .where("userUid", "==", uid).limit(1).get();
      if (!linkedSnap.empty) {
        const linkedData = linkedSnap.docs[0].data();
        if (linkedCollection === "facultyMembers") {
          const singleSource = await facultySingleSourceOn(db, session.collegeId);
          // Additive: tells the staff edit pages (switched-on colleges only) that this person's profile
          // content lives on the Faculty record, so they save there. Absent everywhere else.
          return NextResponse.json({
            user: { ...mergeFacultyWithLogin(migrateFacultyDoc(linkedData), user, singleSource), recordId: linkedSnap.docs[0].id, ...(singleSource ? { facultyRecordSource: true } : {}) },
          });
        }
        return NextResponse.json({ user: { ...migrateSupportingStaffDoc(linkedData), ...user, recordId: linkedSnap.docs[0].id } });
      }
    }

    return NextResponse.json({ user });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[college/users/[uid] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE");
    const { uid } = await params;
    const body = (await readJsonBody(request)) as Partial<{
      isActive: boolean;
      name: string;
      email: string;
      collegeEmail: string;
      employeeId: string;
      department: string;
      phone: string;
      academicProfile: Record<string, unknown>;
      profilePhotoUrl: string;
      newPassword: string;
      // Promotes this person into a new role on their SAME account/login -
      // their own Leave/personal-details/teaching-assignment data is already
      // keyed by uid (or facultyId, itself linked via uid), never by role, so
      // it keeps working automatically with no migration needed.
      role: string;
    }> & PersonalDetailsInput;

    if (body.newPassword !== undefined && body.newPassword.length < 6) {
      return NextResponse.json({ error: "The password must be at least 6 characters." }, { status: 400 });
    }

    const db = getAdminDb();

    const { targetSnap, error, status } = await loadTargetInScope(db, session, uid);
    if (!targetSnap) return NextResponse.json({ error }, { status });
    const target = targetSnap.data() as { role: string; sectionId?: string; name?: string; department?: string; departments?: string[]; email?: string; collegeEmail?: string };

    // A faculty member's login email is changed by the College Office only (it also has to change the Faculty record,
    // the mirrors and every signed-in device) - see lib/faculty/changeCollegeEmail.ts. Other roles are unchanged.
    if (target.role === "PANEL_MEMBER" && changesFacultyLoginEmail(target, body)) {
      return NextResponse.json({ error: COLLEGE_EMAIL_CHANGE_REDIRECT_MESSAGE, code: "COLLEGE_EMAIL_MANAGED_BY_OFFICE" }, { status: 409 });
    }

    // Single source of truth (switch-gated, no-op elsewhere): a faculty-linked person's profile content and
    // mirrored identity fields are edited on the Faculty record, never copied onto the login. Refused BEFORE
    // any write (password / Auth email / Firestore) so a refusal changes nothing.
    if ((target.role === "HOD" || target.role === "PANEL_MEMBER" || target.role === "DEPARTMENT_OFFICE") && (await facultySingleSourceOn(db, session.collegeId))) {
      const block = singleSourceBlockFor(body, targetSnap.data() ?? {});
      if (block && (await hasLinkedFacultyRecord(db, session.collegeId, uid))) {
        return NextResponse.json({ error: block.message, code: "FACULTY_RECORD_IS_SOURCE", fields: block.fields }, { status: block.status });
      }
    }

    const roleChanged = body.role !== undefined && body.role !== target.role;
    if (roleChanged) {
      if (session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") {
        return NextResponse.json({ error: "Only the Principal or Vice Principal can change a staff member's role" }, { status: 403 });
      }
      if (!MANAGEABLE_STAFF_ROLES.includes(body.role! as UserRole)) {
        return NextResponse.json({ error: "Not a valid role to promote into" }, { status: 400 });
      }
    }

    // This generic account editor only ever offers ONE department field - safe
    // for an HOD who heads just one (mirrors it into `departments` below so the
    // two stay in sync), but an HOD already running two or more must be
    // reassigned from the Departments page instead, or this single-value save
    // would silently look like a no-op (getHodDepartmentScope prefers the
    // untouched `departments` array) while actually drifting `department`
    // (the legacy display field) out of sync with it.
    if (body.department !== undefined && target.role === "HOD" && (target.departments?.length ?? 0) > 1) {
      return NextResponse.json(
        { error: "This HOD manages multiple departments - change their assignments from the Departments page" },
        { status: 400 }
      );
    }

    if (body.newPassword !== undefined) {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      await auth.updateUser(uid, { password: body.newPassword });
    }

    // Sign-in authenticates against the Firebase Auth user, not this Firestore
    // doc, so changing the address here alone left the account still logging in
    // under its OLD email and rejecting the new one. The login username is the
    // college email for real staff and the personal one for a Class Leader -
    // the same split /api/college/users POST enforces when creating them.
    // Resolved from what the doc will hold AFTER this patch, not just what was
    // sent: the college email is the username when there is one, but plenty of
    // accounts predate that rule and still sign in with their personal address,
    // so it falls back rather than skipping the sync and stranding them.
    const finalCollegeEmail = (body.collegeEmail ?? target.collegeEmail ?? "").trim();
    const finalEmail = (body.email ?? target.email ?? "").trim();
    const newLoginEmail = target.role === "CLASS_LEADER" ? finalEmail : (finalCollegeEmail || finalEmail);
    if (newLoginEmail) {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      const current = await auth.getUser(uid).catch(() => null);
      if (current && current.email !== newLoginEmail) {
        try {
          await auth.updateUser(uid, { email: newLoginEmail });
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (code === "auth/email-already-exists") {
            return NextResponse.json({ error: "That email is already used by another account" }, { status: 409 });
          }
          if (code === "auth/invalid-email") {
            return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
          }
          throw e;
        }
      }
    }

    // Empty string clears the photo - everything else must be a real upload of
    // ours. The value already on the record always passes: the edit forms load
    // the stored URL into their state and send it back on every save, so a
    // PATCH that does not touch the photo still carries it, and re-validating
    // a value we persisted ourselves rejected the save with "Invalid photo
    // URL" having changed nothing.
    const existingPhotoUrl = (targetSnap.data() as { profilePhotoUrl?: string } | undefined)?.profilePhotoUrl ?? "";
    if (
      body.profilePhotoUrl !== undefined &&
      body.profilePhotoUrl !== "" &&
      body.profilePhotoUrl !== existingPhotoUrl &&
      (!body.profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/") ||
        !body.profilePhotoUrl.includes(encodeURIComponent(`profile-photos/${uid}_`)))
    ) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    const now = new Date();
    const updates: Record<string, unknown> = { updatedAt: now, ...buildPersonalDetailsUpdate(body) };

    if (body.isActive !== undefined) updates.isActive = body.isActive;
    if (body.name !== undefined && body.name.trim()) updates.name = formatNameWithTitle(body.name); // Name-case standard
    if (body.email !== undefined && body.email.trim()) updates.email = body.email.trim();
    if (body.collegeEmail !== undefined) updates.collegeEmail = body.collegeEmail;
    if (body.employeeId !== undefined) updates.employeeId = body.employeeId;
    if (body.department !== undefined) {
      updates.department = body.department;
      // Single-department HOD only (multi-department is rejected above) -
      // keep the canonical array mirroring the one legacy field this form edits.
      if (target.role === "HOD") updates.departments = body.department ? [body.department] : [];
    }
    if (roleChanged) updates.role = body.role;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.academicProfile !== undefined) {
      const degreeErr = degreeTypeError(body.academicProfile);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
    }
    if (body.academicProfile !== undefined) updates.academicProfile = normalizeAcademicProfile(body.academicProfile);
    if (body.profilePhotoUrl !== undefined) updates.profilePhotoUrl = body.profilePhotoUrl;

    // The photo belongs to the person's faculty record (source of truth) - written first, then the mirror below.
    if (body.profilePhotoUrl !== undefined) await setLinkedFacultyPhoto(db, session.collegeId, uid, body.profilePhotoUrl);

    await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("users")
      .doc(uid)
      // Drop the old-named twin of any personal key written above on a not-yet-migrated doc.
      .update(withLegacyPersonalKeysDeleted(updates, FieldValue.delete()));

    if (body.department !== undefined) {
      await syncDepartmentHod(db, session.collegeId, {
        uid,
        role: roleChanged ? body.role! : target.role,
        name: (updates.name as string | undefined) ?? target.name ?? "",
        department: body.department,
      });
    }

    if (roleChanged) {
      // syncDepartmentHod only ever ASSIGNS a department's hodUid, it never
      // clears one - so a person promoted OFF of HOD would otherwise keep
      // showing as their old department's head forever.
      if (target.role === "HOD" && target.department) {
        const deptSnap = await db.collection("colleges").doc(session.collegeId).collection("departments")
          .where("name", "==", target.department).limit(1).get();
        if (!deptSnap.empty && (deptSnap.docs[0].data() as { hodUid?: string }).hodUid === uid) {
          await deptSnap.docs[0].ref.update({ hodUid: FieldValue.delete(), hodName: FieldValue.delete(), updatedAt: now }).catch(() => {});
        }
      }
      // Promoted INTO HOD with a department already on file (not touched by
      // this request) - the syncDepartmentHod call above only fires when
      // body.department is explicitly sent, so this covers the plain
      // role-only promotion case too.
      if (body.role === "HOD" && body.department === undefined && target.department) {
        await syncDepartmentHod(db, session.collegeId, {
          uid,
          role: "HOD",
          name: (updates.name as string | undefined) ?? target.name ?? "",
          department: target.department,
        });
      }
    }

    // Keep systemUsers in sync (name/photo/role are the only fields mirrored there)
    if ((body.name !== undefined && body.name.trim()) || body.profilePhotoUrl !== undefined || roleChanged) {
      await db.collection("systemUsers").doc(uid).set(
        {
          ...(body.name !== undefined && body.name.trim() ? { name: formatNameWithTitle(body.name) } : {}),
          ...(body.profilePhotoUrl !== undefined ? { profilePhotoUrl: body.profilePhotoUrl } : {}),
          ...(roleChanged ? { role: body.role } : {}),
        },
        { merge: true }
      );
    }

    // Deactivating a Class Leader frees up its Section for a new one.
    if (body.isActive === false && target.role === "CLASS_LEADER" && target.sectionId) {
      await db
        .collection("colleges")
        .doc(session.collegeId)
        .collection("sections")
        .doc(target.sectionId)
        .update({ classLeaderUid: FieldValue.delete(), classLeaderName: FieldValue.delete(), updatedAt: now });
    }

    // A deactivated person can't keep a seat: the seat would still list them as
    // its holder while every route skips them. Vacate each one (kept in its
    // history) so it shows as open and can be re-assigned.
    if (body.isActive === false) {
      const heldSeatIds = (target as { seatIds?: string[] }).seatIds ?? [];
      for (const seatId of heldSeatIds) {
        try {
          await assignSeat(db, session.collegeId, seatId, { uid: null, outgoing: { action: "DEACTIVATE" }, note: "Holder deactivated" }, { uid: session.uid, name: "Staff deactivation" });
        } catch (e) {
          console.error("[users/[uid] PATCH] couldn't vacate seat", seatId, e);
        }
      }
    }

    const action = roleChanged ? "STAFF_ROLE_CHANGED"
      : body.isActive === false ? "USER_DEACTIVATED" : body.isActive === true ? "USER_REACTIVATED" : "USER_UPDATED";
    let actorName = "Unknown";
    try {
      const actorSnap = await db
        .collection("colleges")
        .doc(session.collegeId)
        .collection("users")
        .doc(session.uid)
        .get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }

    await writeAuditLogSafe(db, session.collegeId, { action: action, performedBy: session.uid, performedByName: actorName, targetId: uid, details: roleChanged ? { fromRole: target.role, toRole: body.role } : { role: target.role } });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[college/users/[uid] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

/**
 * Permanently removes a staff account - the Firestore user doc, the
 * systemUsers pointer, the Firebase Auth login and that uid's own
 * notifications. Mirrors the Super Admin's own delete (api/admin/users/[uid]),
 * scoped to one college.
 *
 * Principal tier only, even though PATCH above also serves HOD and College
 * Office: deactivating is reversible and delete is not, so the narrower guard
 * is deliberate rather than inherited.
 *
 * Two refusals rather than dangling references. A login that still holds a
 * role seat, or is still named as a department's HOD, is left alone and the
 * caller is told what to clear first - the same order Role Assignments already
 * insists on ("vacate this role first, then delete it"). Deleting through
 * either of those leaves a seat pointing at a uid that no longer exists.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const { uid } = await params;

    if (uid === session.uid) {
      return NextResponse.json({ error: "You cannot delete your own account" }, { status: 400 });
    }

    const db = getAdminDb();
    const { targetSnap, error, status } = await loadTargetInScope(db, session, uid);
    if (!targetSnap) return NextResponse.json({ error }, { status });
    const target = targetSnap.data() as { name?: string; role?: string; email?: string; collegeEmail?: string };
    const who = target.name ?? "This account";

    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const [seatsSnap, deptsSnap] = await Promise.all([
      collegeRef.collection("roleSeats").where("holderUid", "==", uid).get(),
      collegeRef.collection("departments").where("hodUid", "==", uid).get(),
    ]);
    const heldSeats = seatsSnap.docs.filter((d) => (d.data() as { isActive?: boolean }).isActive !== false);
    if (heldSeats.length > 0) {
      const labels = heldSeats.map((d) => (d.data() as { label?: string }).label ?? "a role").join(", ");
      return NextResponse.json(
        { error: `${who} still holds ${labels}. Vacate that from Role Assignments first, then delete.` },
        { status: 409 }
      );
    }
    if (!deptsSnap.empty) {
      const names = deptsSnap.docs.map((d) => (d.data() as { name?: string }).name ?? "a department").join(", ");
      return NextResponse.json(
        { error: `${who} is still the HOD of ${names}. Assign a new HOD there first, then delete.` },
        { status: 409 }
      );
    }

    await collegeRef.collection("users").doc(uid).delete();

    // This uid's own notifications, left as dead data otherwise.
    const notifSnap = await collegeRef.collection("notifications").where("toUid", "==", uid).get();
    if (!notifSnap.empty) {
      const batch = db.batch();
      notifSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    await db.collection("systemUsers").doc(uid).delete().catch(() => {});

    // Best-effort, same as the Super Admin's delete: the Firestore record is
    // already gone, so a login that outlives it has nothing left to sign in to.
    try {
      const { getAdminAuth } = await import("@/lib/firebase/admin");
      const auth = await getAdminAuth();
      await auth.deleteUser(uid);
    } catch (authErr) {
      console.warn("[college/users/[uid] DELETE] Auth deletion failed (non-fatal):", authErr);
    }

    let actorName = "Unknown";
    try {
      const actorSnap = await collegeRef.collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }

    await collegeRef.collection("auditLogs").add({
      collegeId: session.collegeId,
      action: "USER_DELETED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: uid,
      details: { name: target.name ?? "", role: target.role ?? "", email: target.collegeEmail || target.email || "" },
      timestamp: new Date(),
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
    console.error("[college/users/[uid] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
