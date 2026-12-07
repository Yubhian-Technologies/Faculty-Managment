export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { collegeEndTime, collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import {
  addDays, cleanPermissionInput, correctionWindowStart, coveredDates, overlaps, weekdaysLabel, MAX_PERMISSION_REASON,
  type AttendancePermission,
} from "@/lib/attendance/attendancePermission";
import { permissionsCol, readPermission, rejudgeDays } from "@/lib/attendance/attendancePermissionServer";
import { attendancePageFor, canGrantTo, grantScope } from "@/lib/attendance/attendancePermissionAccess";

// PATCH { action: "EDIT", from, to, weekdays, checkInBy?, checkOutFrom?, reason, expectedUpdatedAt }
//     | { action: "END", reason, expectedUpdatedAt }   (ends it from today; days before keep it)
// Days recorded inside the correction window up to today that the old or new version covered are judged again.

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as Record<string, unknown> & { action?: unknown; expectedUpdatedAt?: unknown };
    const db = getAdminDb();
    const ref = permissionsCol(db, session.collegeId).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Permission not found. It may have been deleted." }, { status: 404 });
    const old = readPermission(id, snap.data());
    const scope = await grantScope(db, session.collegeId, session);
    if (!canGrantTo(session, scope, old)) return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    if (old.status !== "ACTIVE") return NextResponse.json({ error: "This permission has already ended." }, { status: 409 });
    if (typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt !== old.updatedAt) {
      return NextResponse.json({ error: "Someone changed this permission meanwhile. Reload and try again.", code: "STALE" }, { status: 409 });
    }

    const today = istDateKey(new Date());
    const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();
    let next: AttendancePermission;
    let note = "";

    if (body.action === "END") {
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, MAX_PERMISSION_REASON) : "";
      if (!reason) return NextResponse.json({ error: "Enter why the permission is ended." }, { status: 400 });
      if (old.to < today) return NextResponse.json({ error: "This permission has already ended." }, { status: 409 });
      // From today: days before keep it. Not started yet (or starting today) = withdrawn whole.
      const yesterday = addDays(today, -1);
      next = old.from > yesterday
        ? { ...old, status: "REVOKED", updatedAt: now }
        : { ...old, to: yesterday, updatedAt: now };
      note = `Ended from ${dmy(today)}: ${reason}`;
    } else if (body.action === "EDIT") {
      const clean = cleanPermissionInput(body, { today, lateAfter, endTime, keepFrom: old.from });
      if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
      next = { ...old, ...clean.value, updatedAt: now };
      const others = (await permissionsCol(db, session.collegeId).where("uid", "==", old.uid).get()).docs
        .map((d) => readPermission(d.id, d.data())).filter((p) => p.id !== id && p.status === "ACTIVE");
      const clash = others.find((p) => overlaps(p, next));
      if (clash) {
        return NextResponse.json({ error: `${old.name} already has another permission from ${dmy(clash.from)} to ${dmy(clash.to)} (${weekdaysLabel(clash.weekdays)}).`, code: "PERMISSION_EXISTS" }, { status: 409 });
      }
      const changed = (["from", "to", "checkInBy", "checkOutFrom", "reason"] as const)
        .filter((k) => old[k] !== next[k]).map((k) => `${k}: ${old[k] ?? "-"} -> ${next[k] ?? "-"}`);
      if (old.weekdays.join() !== next.weekdays.join()) changed.push(`days: ${weekdaysLabel(old.weekdays)} -> ${weekdaysLabel(next.weekdays)}`);
      if (changed.length === 0) return NextResponse.json({ permission: old, rejudged: { changed: 0, lateRemoved: 0, lateAdded: 0 } });
      note = changed.join("; ");
    } else {
      return NextResponse.json({ error: "Choose to edit or end the permission." }, { status: 400 });
    }

    next.history = [...old.history, { at: now, byUid: session.uid, byName: actor, action: (body.action === "END" ? "ENDED" : "EDITED") as "ENDED" | "EDITED", note }].slice(-50);
    const { id: _id, ...data } = next;
    void _id;
    // Optimistic check against a concurrent edit, then write.
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      if ((fresh.data() as { updatedAt?: string } | undefined)?.updatedAt !== old.updatedAt) throw new Error("STALE");
      tx.set(ref, data);
    });

    const windowStart = correctionWindowStart(today);
    const days = [...new Set([...coveredDates(old, windowStart, today), ...coveredDates({ ...next, status: "ACTIVE" }, windowStart, today)])].sort();
    const rejudged = await rejudgeDays(db, session.collegeId, old.uid, days, lateAfter);

    await notify(db, session.collegeId, old.uid, "ATTENDANCE_PERMISSION",
      body.action === "END" ? "Attendance Permission Ended" : "Attendance Permission Changed",
      `${actor || "Your HOD"} ${body.action === "END" ? "ended" : "changed"} your attendance permission. ${note}`,
      attendancePageFor(old.role)).catch(() => undefined);
    await writeAuditLogSafe(db, session.collegeId, {
      action: body.action === "END" ? "ATTENDANCE_PERMISSION_ENDED" : "ATTENDANCE_PERMISSION_EDITED",
      performedBy: session.uid, performedByName: actor, targetId: id,
      details: { uid: old.uid, name: old.name, note, daysRejudged: rejudged.changed },
    });
    return NextResponse.json({ permission: next, rejudged });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "STALE") {
      return NextResponse.json({ error: "Someone changed this permission meanwhile. Reload and try again.", code: "STALE" }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[attendance/permissions/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
