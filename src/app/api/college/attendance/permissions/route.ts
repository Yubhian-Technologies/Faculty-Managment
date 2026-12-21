export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { collegeEndTime, collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { dmy } from "@/lib/utils";
import {
  cleanPermissionInput, correctionWindowStart, overlaps, weekdaysLabel,
  type AttendancePermission,
} from "@/lib/attendance/attendancePermission";
import { permissionsCol, readPermission } from "@/lib/attendance/attendancePermissionServer";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import {
  canGrantTo, canRequestPermission, canSeePermission, classesAfter, grantScope, notifyApproversOfRequest,
} from "@/lib/attendance/attendancePermissionAccess";

// Attendance Permissions (Faculty / HOD request -> HOD / Principal accepts, rejects, or modifies & accepts).
// GET            -> { permissions, people, settings } (HOD / Principal / VP: incoming requests & active permissions)
// GET ?mine=1    -> { permissions, requests, canRequest, settings } (caller's own active permissions & request history)
// GET ?settings=1 -> { settings }
// POST { from, to, weekdays, checkInBy?, checkOutFrom?, reason, dryRun? }
//   -> dryRun: { classesAfter: { [uid]: [...] } } (nothing written) | { permission, created: 1 }

const SELF_ROLES = ["PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    if (new URL(request.url).searchParams.get("mine") === "1") {
      const session = await requireCollegeMember(...SELF_ROLES);
      const today = istDateKey(new Date());
      const [snap, lateAfter, endTime, userSnap] = await Promise.all([
        permissionsCol(db, session.collegeId).where("uid", "==", session.uid).get(),
        collegeLateAfter(db, session.collegeId),
        collegeEndTime(db, session.collegeId),
        db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get(),
      ]);
      const user = userSnap.data() as { seatRoles?: string[] } | undefined;
      const requests = snap.docs
        .map((d) => readPermission(d.id, d.data()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const permissions = requests
        .filter((p) => p.status === "ACTIVE" && p.to >= today)
        .sort((a, b) => a.from.localeCompare(b.from));
      const canRequest = canRequestPermission({ role: session.role, seatRoles: user?.seatRoles });
      return NextResponse.json({
        permissions,
        requests,
        canRequest,
        settings: { lateAfter, endTime, today, windowStart: today },
      });
    }
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    if (new URL(request.url).searchParams.get("settings") === "1") {
      const today = istDateKey(new Date());
      const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
      return NextResponse.json({ settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
    }
    const scope = await grantScope(db, session.collegeId, session);
    const [snap, lateAfter, endTime, officeOnly] = await Promise.all([
      permissionsCol(db, session.collegeId).get(),
      collegeLateAfter(db, session.collegeId),
      collegeEndTime(db, session.collegeId),
      session.role === "HOD" ? officeOnlySetOrNone(db, session.collegeId) : Promise.resolve(null),
    ]);
    const permissions = snap.docs.map((d) => readPermission(d.id, d.data()))
      .filter((p) => canSeePermission(session, scope, p, officeOnly?.uids))
      .map((p) => ({ ...p, canEdit: canGrantTo(session, scope, p, officeOnly?.uids) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const today = istDateKey(new Date());
    return NextResponse.json({ permissions, people: [], settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
  } catch (err) {
    return fail(err, "attendance/permissions GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...SELF_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown> & { dryRun?: unknown };
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);

    const [userSnap, lateAfter, endTime, officeOnly] = await Promise.all([
      college.collection("users").doc(session.uid).get(),
      collegeLateAfter(db, session.collegeId),
      collegeEndTime(db, session.collegeId),
      officeOnlySetOrNone(db, session.collegeId),
    ]);
    if (!userSnap.exists) {
      return NextResponse.json({ error: "User profile not found." }, { status: 404 });
    }
    const user = userSnap.data() as { name?: string; department?: string; role?: string; seatRoles?: string[]; isActive?: boolean };
    if (user.isActive === false || !canRequestPermission({ role: session.role, seatRoles: user.seatRoles })) {
      return NextResponse.json({ error: "Only faculty, HODs, and unit heads can submit attendance permission requests." }, { status: 403 });
    }

    const today = istDateKey(new Date());
    const clean = cleanPermissionInput(body, { today, lateAfter, endTime, noBackdate: true });
    if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
    const v = clean.value;

    // The same request sent again returns the pending one; any other overlap is refused. `find` reads the person's own.
    const mine = permissionsCol(db, session.collegeId).where("uid", "==", session.uid);
    const find = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
      const open = docs.map((d) => readPermission(d.id, d.data())).filter((p) => p.status === "ACTIVE" || p.status === "PENDING");
      return {
        same: open.find((p) => p.status === "PENDING" && p.from === v.from && p.to === v.to && p.weekdays.join() === v.weekdays.join()
          && (p.checkInBy ?? "") === (v.checkInBy ?? "") && (p.checkOutFrom ?? "") === (v.checkOutFrom ?? "")),
        clash: open.find((p) => overlaps(p, v)),
      };
    };
    const repeated = (p: AttendancePermission) => NextResponse.json({ permission: p, created: 0, alreadyExists: true });
    const refused = (p: AttendancePermission) => NextResponse.json({
      error: `You already have ${p.status === "PENDING" ? "a pending request" : "an active permission"} from ${dmy(p.from)} to ${dmy(p.to)} (${weekdaysLabel(p.weekdays)}).`,
      code: "PERMISSION_EXISTS",
    }, { status: 409 });
    const prior = find((await mine.get()).docs);
    if (prior.same) return repeated(prior.same);
    if (prior.clash) return refused(prior.clash);

    if (body.dryRun === true) {
      const warnings: Record<string, Awaited<ReturnType<typeof classesAfter>>> = {};
      if (v.checkOutFrom) {
        const list = await classesAfter(db, session.collegeId, session.uid, v.checkOutFrom, v.from, v.to, v.weekdays, today).catch(() => []);
        if (list.length) warnings[session.uid] = list;
      }
      return NextResponse.json({ classesAfter: warnings });
    }

    const actorName = user.name ?? "";
    const now = new Date().toISOString();
    const ref = permissionsCol(db, session.collegeId).doc();
    const p: AttendancePermission = {
      id: ref.id,
      collegeId: session.collegeId,
      uid: session.uid,
      name: actorName,
      department: user.department ?? "",
      role: session.role,
      ...v,
      status: "PENDING",
      grantedBy: "",
      grantedByName: "",
      grantedByRole: "",
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, byUid: session.uid, byName: actorName, action: "REQUESTED", note: v.reason }],
    };
    const { id: _id, ...data } = p;
    void _id;
    // Checked again inside the write: the per-person lock document makes two simultaneous submissions collide.
    const lockRef = college.collection("attendancePermissionLocks").doc(session.uid);
    const raced = await db.runTransaction(async (tx) => {
      await tx.get(lockRef);
      const again = find((await tx.get(mine)).docs);
      if (again.same || again.clash) return again;
      tx.set(ref, data);
      tx.set(lockRef, { lastRequestId: ref.id, updatedAt: now });
      return null;
    });
    if (raced?.same) return repeated(raced.same);
    if (raced?.clash) return refused(raced.clash);

    const what = [p.checkInBy ? `check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" and ");
    await notifyApproversOfRequest(
      db,
      session.collegeId,
      { uid: session.uid, name: actorName, role: session.role, department: p.department, isOfficeOnly: !!officeOnly?.uids.has(session.uid) },
      "Attendance Permission Request",
      `${actorName || "A faculty member"} requested permission to ${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}. Reason: ${p.reason}`,
    ).catch(() => undefined);

    await writeAuditLogSafe(db, session.collegeId, {
      action: "ATTENDANCE_PERMISSION_REQUESTED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: p.id,
      details: { uid: p.uid, name: p.name, from: p.from, to: p.to, weekdays: p.weekdays, checkInBy: p.checkInBy, checkOutFrom: p.checkOutFrom, reason: p.reason },
    });

    return NextResponse.json({ permission: p, created: 1 }, { status: 201 });
  } catch (err) {
    return fail(err, "attendance/permissions POST");
  }
}
