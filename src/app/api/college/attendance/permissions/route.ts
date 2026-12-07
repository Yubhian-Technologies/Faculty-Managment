export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { collegeEndTime, collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import {
  cleanPermissionInput, correctionWindowStart, coveredDates, overlaps, weekdaysLabel,
  type AttendancePermission,
} from "@/lib/attendance/attendancePermission";
import { permissionsCol, readPermission, rejudgeDays } from "@/lib/attendance/attendancePermissionServer";
import { officeOnlySet } from "@/lib/faculty/officeOnly";
import {
  attendancePageFor, canGrantTo, canSeePermission, classesAfter, grantablePeople, grantScope,
} from "@/lib/attendance/attendancePermissionAccess";

// Attendance Permissions (Faculty Attendance > Permissions; rules: lib/attendance/attendancePermission.ts).
// GET            -> { permissions, people, settings }     (HOD / Principal / VP: what they may see and give)
// GET ?mine=1    -> { permissions }                      (anyone who checks in: their own)
// GET ?settings=1 -> { settings }                         (the form opened from the daily report)
// POST { uids[], from, to, weekdays, checkInBy?, checkOutFrom?, reason, dryRun? }
//   -> dryRun: { classesAfter: { [uid]: [...] } } (nothing written) | { created: n, rejudged }

const SELF_ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;
const MAX_PEOPLE = 50;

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
      const snap = await permissionsCol(db, session.collegeId).where("uid", "==", session.uid).get();
      const permissions = snap.docs.map((d) => readPermission(d.id, d.data()))
        .filter((p) => p.status === "ACTIVE" && p.to >= today)
        .sort((a, b) => a.from.localeCompare(b.from));
      return NextResponse.json({ permissions });
    }
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    if (new URL(request.url).searchParams.get("settings") === "1") {
      const today = istDateKey(new Date());
      const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
      return NextResponse.json({ settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
    }
    const scope = await grantScope(db, session.collegeId, session);
    const [snap, people, lateAfter, endTime] = await Promise.all([
      permissionsCol(db, session.collegeId).get(),
      grantablePeople(db, session.collegeId, session, scope),
      collegeLateAfter(db, session.collegeId),
      collegeEndTime(db, session.collegeId),
    ]);
    const permissions = snap.docs.map((d) => readPermission(d.id, d.data()))
      .filter((p) => canSeePermission(session, scope, p))
      .map((p) => ({ ...p, canEdit: canGrantTo(session, scope, p) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const today = istDateKey(new Date());
    return NextResponse.json({ permissions, people, settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
  } catch (err) {
    return fail(err, "attendance/permissions GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as Record<string, unknown> & { uids?: unknown; dryRun?: unknown };
    const db = getAdminDb();
    const today = istDateKey(new Date());
    const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
    const clean = cleanPermissionInput(body, { today, lateAfter, endTime });
    if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
    const v = clean.value;
    const uids = Array.isArray(body.uids) ? [...new Set(body.uids.map(String).filter(Boolean))] : [];
    if (uids.length === 0) return NextResponse.json({ error: "Select at least one person." }, { status: 400 });
    if (uids.length > MAX_PEOPLE) return NextResponse.json({ error: `Select at most ${MAX_PEOPLE} people at a time.` }, { status: 400 });

    const college = db.collection("colleges").doc(session.collegeId);
    const scope = await grantScope(db, session.collegeId, session);
    const userSnaps = await db.getAll(...uids.map((u) => college.collection("users").doc(u)));
    const targets = userSnaps.map((s) => ({ uid: s.id, exists: s.exists, ...(s.data() as { name?: string; department?: string; role?: string } | undefined) }));
    const officeOnly = session.role === "HOD" ? await officeOnlySet(db, session.collegeId) : null;
    const notAllowed = targets.filter((t) => !t.exists || !canGrantTo(session, scope, t) || officeOnly?.uids.has(t.uid));
    if (notAllowed.length) {
      return NextResponse.json({ error: `You can't give a permission to ${notAllowed.map((t) => t.name || "this person").join(", ")}.` }, { status: 403 });
    }

    // One active permission per person per day.
    const existing = await Promise.all(uids.map((u) => permissionsCol(db, session.collegeId).where("uid", "==", u).get()));
    const clashes: string[] = [];
    targets.forEach((t, i) => {
      const clash = existing[i].docs.map((d) => readPermission(d.id, d.data())).find((p) => p.status === "ACTIVE" && overlaps(p, v));
      if (clash) clashes.push(`${t.name ?? ""} already has one from ${dmy(clash.from)} to ${dmy(clash.to)} (${weekdaysLabel(clash.weekdays)})`);
    });
    if (clashes.length) {
      return NextResponse.json({ error: `${clashes.join("; ")}. Edit that permission instead.`, code: "PERMISSION_EXISTS" }, { status: 409 });
    }

    if (body.dryRun === true) {
      const warnings: Record<string, Awaited<ReturnType<typeof classesAfter>>> = {};
      if (v.checkOutFrom) {
        for (const t of targets) {
          const list = await classesAfter(db, session.collegeId, t.uid, v.checkOutFrom, v.from, v.to, v.weekdays, today).catch(() => []);
          if (list.length) warnings[t.uid] = list;
        }
      }
      return NextResponse.json({ classesAfter: warnings });
    }

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();
    const created: AttendancePermission[] = [];
    for (const t of targets) {
      const ref = permissionsCol(db, session.collegeId).doc();
      const p: AttendancePermission = {
        id: ref.id, collegeId: session.collegeId, uid: t.uid, name: t.name ?? "", department: t.department ?? "", role: t.role ?? "",
        ...v, status: "ACTIVE",
        grantedBy: session.uid, grantedByName: actor, grantedByRole: session.role,
        createdAt: now, updatedAt: now,
        history: [{ at: now, byUid: session.uid, byName: actor, action: "GRANTED" }],
      };
      const { id: _id, ...data } = p;
      void _id;
      await ref.set(data);
      created.push(p);
    }

    // Days already recorded (back to the correction window, up to today) are judged again under it.
    const rejudged = { changed: 0, lateRemoved: 0, lateAdded: 0 };
    for (const p of created) {
      const r = await rejudgeDays(db, session.collegeId, p.uid, coveredDates(p, correctionWindowStart(today), today), lateAfter);
      rejudged.changed += r.changed; rejudged.lateRemoved += r.lateRemoved; rejudged.lateAdded += r.lateAdded;
      const what = [p.checkInBy ? `check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" and ");
      await notify(db, session.collegeId, p.uid, "ATTENDANCE_PERMISSION", "Attendance Permission Given",
        `${actor || "Your HOD"} gave you permission to ${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}. Reason: ${p.reason}`,
        attendancePageFor(p.role)).catch(() => undefined);
      await writeAuditLogSafe(db, session.collegeId, {
        action: "ATTENDANCE_PERMISSION_GRANTED", performedBy: session.uid, performedByName: actor, targetId: p.id,
        details: { uid: p.uid, name: p.name, from: p.from, to: p.to, weekdays: p.weekdays, checkInBy: p.checkInBy, checkOutFrom: p.checkOutFrom, reason: p.reason, daysRejudged: r.changed },
      });
    }
    return NextResponse.json({ created: created.length, rejudged }, { status: 201 });
  } catch (err) {
    return fail(err, "attendance/permissions POST");
  }
}
