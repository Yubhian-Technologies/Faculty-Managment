export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember, isDepartmentOffice } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { forgetHeldRoles } from "@/lib/auth/liveRoles";
import { seatBlockReason } from "@/lib/roles/seatEligibility";
import { sanitizeOfficeHrefs } from "@/lib/departments/officeAccess";
import { officeAccessRef } from "@/lib/attendance/officeCorrectionAccess";

/**
 * Appointing the department's OWN faculty / Technical staff as Department Office delegates (several, each with
 * their own modules - the office work is divided between them), and standing them back down again.
 *
 * The post used to mean a separate login created from scratch, with its own
 * college email and temporary password (`role: "DEPARTMENT_OFFICE"`, see
 * /api/college/users POST). It is now a hat an existing faculty member wears:
 * the seat is recorded as "DEPARTMENT_OFFICE" in their own account's
 * `seatRoles`, exactly as an HOD's seat is recorded on the faculty member who
 * holds it.
 *
 * Nothing downstream needed teaching to understand that:
 *   - `orderHeldRoles` already maps a stored DEPARTMENT_OFFICE to HOD, so the
 *     appointee's held roles become ["HOD", "PANEL_MEMBER"] - every HOD module
 *     for this department, and their own faculty work still beside it.
 *   - `resolveHeldRoles` re-reads `seatRoles` on every guarded request, so
 *     standing someone down takes effect within the cache window rather than
 *     when their cookie expires.
 *   - api/auth/session sets `realRole` from the seat, which is what keeps an
 *     office head from appointing (and so replacing) another one.
 *
 * Deliberately NOT built on the roleSeats collection: those seats are the
 * Principal's to fill from Role Assignments, and this one is the HOD's alone.
 *
 * Accounts appointed the old way still work and are still listed and removed
 * by the page - see the DELETE branch.
 */

const SEAT = "DEPARTMENT_OFFICE";
// A department may share its office work between several delegates (each with their own modules, see
// ./access). Capped so the roster stays a short, readable list.
const MAX_OFFICE_DELEGATES = 10;

// The HOD's own department, and the fact that they are a real HOD rather than
// the office head they appointed. Both checks are the same ones
// /api/college/users POST makes for the account-creating path this replaces.
async function hodContext() {
  const session = await requireCollegeMember("HOD");
  if (isDepartmentOffice(session)) {
    return { error: "Only the Head of Department can appoint a Department Office head", status: 403 as const };
  }
  const db = getAdminDb();
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
  if (scope.ownDepartmentNames.length > 1) {
    return {
      error: "You manage more than one department - switch to the one you are appointing for first",
      status: 400 as const,
    };
  }
  const department = scope.ownDepartmentNames[0] ?? "";
  if (!department) return { error: "You do not head a department", status: 403 as const };
  return { session, db, scope, department };
}

// Everyone who currently holds the post for `department` - faculty carrying the seat, plus any standalone login
// from before this was a seat.
async function currentHolders(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  department: string,
  tx?: FirebaseFirestore.Transaction
): Promise<{ uid: string; name: string }[]> {
  const users = db.collection("colleges").doc(collegeId).collection("users");
  const read = (q: FirebaseFirestore.Query) => (tx ? tx.get(q) : q.get());
  const [seated, legacy] = await Promise.all([
    read(users.where("seatRoles", "array-contains", SEAT)),
    read(users.where("role", "==", SEAT).where("department", "==", department)),
  ]);
  const out = new Map<string, { uid: string; name: string }>();
  for (const d of seated.docs) {
    const u = d.data() as { department?: string; isActive?: boolean; name?: string };
    if (u.department === department && u.isActive !== false) out.set(d.id, { uid: d.id, name: u.name ?? "Unknown" });
  }
  for (const d of legacy.docs) {
    const u = d.data() as { isActive?: boolean; name?: string };
    if (u.isActive !== false) out.set(d.id, { uid: d.id, name: u.name ?? "Unknown" });
  }
  return Array.from(out.values());
}

async function writeAudit(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  actorUid: string,
  action: string,
  targetId: string,
  details: Record<string, unknown>
) {
  // Best-effort, same as every other write in this area: the appointment has
  // already happened by this point and a logging failure must not read to the
  // caller as though it had not.
  try {
    let actorName = "Unknown";
    const actorSnap = await db.collection("colleges").doc(collegeId).collection("users").doc(actorUid).get();
    actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    await writeAuditLogSafe(db, collegeId, { action: action, performedBy: actorUid, performedByName: actorName, targetId: targetId, details: details });
  } catch (auditErr) {
    console.error("[college/department-office] audit log write failed", auditErr);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await hodContext();
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const { session, db, scope, department } = ctx;

    const { uid, hrefs: rawHrefs } = (await readJsonBody(request)) as { uid?: string; hrefs?: unknown };
    if (!uid) return NextResponse.json({ error: "Select a faculty or staff member." }, { status: 400 });
    // Optional: the modules this delegate gets (else they follow the department's list).
    const hrefs = rawHrefs === undefined || rawHrefs === null ? null : sanitizeOfficeHrefs(rawHrefs);
    if (rawHrefs !== undefined && rawHrefs !== null && !hrefs) {
      return NextResponse.json({ error: "hrefs must be a list of known modules" }, { status: 400 });
    }

    const users = db.collection("colleges").doc(session.collegeId).collection("users");
    const targetSnap = await users.doc(uid).get();
    if (!targetSnap.exists) return NextResponse.json({ error: "That person was not found in this college" }, { status: 404 });
    const target = targetSnap.data() as {
      name?: string; role?: string; department?: string; seatRoles?: string[]; isActive?: boolean;
    };

    if (target.isActive === false) {
      return NextResponse.json({ error: "That account is inactive" }, { status: 400 });
    }
    // Teaching faculty, or the department's own TECHNICAL supporting staff (Lab Assistant, Programmer ...) - the
    // office work is often theirs. Never Non-Technical / office logins of other units.
    if (target.role === "COLLEGE_STAFF") {
      const staffSnap = await db.collection("colleges").doc(session.collegeId).collection("supportingStaff")
        .where("userUid", "==", uid).limit(1).get();
      const staff = staffSnap.docs[0]?.data() as { staffCategory?: string; status?: string } | undefined;
      if (!staff || staff.staffCategory !== "TECHNICAL") {
        return NextResponse.json({ error: "Only teaching faculty or Technical supporting staff can be the Department Office head" }, { status: 400 });
      }
      if (staff.status === "RESIGNED" || staff.status === "RETIRED") {
        return NextResponse.json({ error: `${target.name ?? "They"} has left the college, so they can't be appointed.` }, { status: 400 });
      }
    } else if (target.role !== "PANEL_MEMBER") {
      return NextResponse.json(
        { error: "Only teaching faculty or Technical supporting staff can be the Department Office head" },
        { status: 400 }
      );
    }
    if (!canHodManageFacultyDepartment(scope, target.department ?? "")) {
      return NextResponse.json({ error: "That person is not in your department" }, { status: 403 });
    }
    if ((target.seatRoles ?? []).includes(SEAT)) {
      return NextResponse.json({ error: `${target.name ?? "They"} already holds this post` }, { status: 409 });
    }
    // The HOD already has every power of the post; holding it too would make them read as the office head.
    if (uid === session.uid || (target.seatRoles ?? []).includes("HOD")) {
      return NextResponse.json({ error: "The HOD can't be the Department Office head. Select another faculty member." }, { status: 400 });
    }

    // A RESIGNED/RETIRED faculty member is read-only and can't be appointed (switch-gated; this route grants
    // the seat directly rather than through assignSeat, so it needs its own check).
    const block = await seatBlockReason(db, session.collegeId, uid, target.name);
    if (block) return NextResponse.json({ error: block.message }, { status: block.status });
    const officeOnly = await officeOnlyBlock(db, session.collegeId, { uid, name: target.name });
    if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });

    // Counted and granted in one transaction. The lock document makes two appointments to the same department take
    // turns: without it, two at once could each count 9 and both be added.
    const lock = db.collection("colleges").doc(session.collegeId).collection("departmentOfficeLocks").doc(encodeURIComponent(department));
    const added = await db.runTransaction(async (tx) => {
      await tx.get(lock);
      const holders = await currentHolders(db, session.collegeId, department, tx);
      if (holders.length >= MAX_OFFICE_DELEGATES) return false;
      tx.set(lock, { updatedAt: new Date() });
      tx.update(users.doc(uid), { seatRoles: FieldValue.arrayUnion(SEAT), updatedAt: new Date() });
      return true;
    });
    if (!added) {
      return NextResponse.json(
        { error: `${department} already has ${MAX_OFFICE_DELEGATES} Department Office delegates. Remove one first.` },
        { status: 409 }
      );
    }
    // So their very next request sees the new authority instead of waiting out
    // the held-roles cache.
    if (hrefs) {
      await officeAccessRef(db, session.collegeId, department).set(
        { department, members: { [uid]: { hrefs } }, updatedBy: session.uid, updatedAt: new Date() },
        { merge: true }
      );
    }
    forgetHeldRoles(session.collegeId, uid);
    await writeAudit(db, session.collegeId, session.uid, "DEPARTMENT_OFFICE_APPOINTED", uid, {
      name: target.name ?? "", department, modules: hrefs ? hrefs.length : "all",
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/department-office POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await hodContext();
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const { session, db, department } = ctx;

    const { uid } = (await readJsonBody(request)) as { uid?: string };
    if (!uid) return NextResponse.json({ error: "Nobody to remove" }, { status: 400 });

    const users = db.collection("colleges").doc(session.collegeId).collection("users");
    const targetSnap = await users.doc(uid).get();
    if (!targetSnap.exists) return NextResponse.json({ error: "That person was not found in this college" }, { status: 404 });
    const target = targetSnap.data() as { name?: string; role?: string; department?: string; seatRoles?: string[] };

    if (target.department !== department) {
      return NextResponse.json({ error: "That Department Office head is not in your department" }, { status: 403 });
    }

    if ((target.seatRoles ?? []).includes(SEAT)) {
      // A faculty member standing down: take the hat away and leave the person
      // alone. Deactivating the account here would lock a working teaching
      // faculty member out of the system entirely.
      await users.doc(uid).update({ seatRoles: FieldValue.arrayRemove(SEAT), updatedAt: new Date() });
    } else if (target.role === SEAT) {
      // A standalone login from before the post was a seat. It IS the role, so
      // there is no hat to remove - it is deactivated instead, exactly as this
      // page has always done. Never deleted: it is referenced by whatever they
      // approved or recorded while in post.
      await users.doc(uid).update({ isActive: false, updatedAt: new Date() });
    } else {
      return NextResponse.json({ error: "They are not the Department Office head" }, { status: 400 });
    }

    // Their personal module list goes with the post (best effort: the removal above has already happened).
    await officeAccessRef(db, session.collegeId, department)
      .set({ members: { [uid]: FieldValue.delete() } }, { merge: true })
      .catch((e) => console.error("[college/department-office DELETE] member list not cleared", e));
    forgetHeldRoles(session.collegeId, uid);
    await writeAudit(db, session.collegeId, session.uid, "DEPARTMENT_OFFICE_REMOVED", uid, {
      name: target.name ?? "", department,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/department-office DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
