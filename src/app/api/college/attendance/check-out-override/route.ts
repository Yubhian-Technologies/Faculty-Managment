export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { istDateKey } from "@/lib/attendance/istTime";
import { checkOutBlockerState } from "@/lib/checkOutBlockers/server";
import { cleanOverrideReason } from "@/lib/checkOutBlockers/rules";

// POST { reason } - "Check out anyway": the person has requests waiting for their decision (the college blocks check-out
// on them) and leaves without deciding them. The reason and what was waiting are saved on today's attendance record
// (shown in the attendance reports); the check-out itself (api/college/attendance/check-out) then lets them through for
// a short while. Only when the college allows it (Super Admin > Colleges > Features > Check-Out Approval Block).
const ROLES = ["PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { reason?: unknown };
    const reason = cleanOverrideReason(body?.reason);
    if (!reason) return NextResponse.json({ error: "Enter a reason of at least 3 characters." }, { status: 400 });

    const db = getAdminDb();
    const state = await checkOutBlockerState(db, {
      collegeId: session.collegeId, uid: session.uid, name: session.email || session.uid, role: session.role, roles: session.roles?.length ? session.roles : [session.role],
    });
    if (!state.enabled || state.total === 0) return NextResponse.json({ ok: true, nothingWaiting: true });
    if (!state.allowOverride) {
      return NextResponse.json({ error: "Your college does not allow checking out with requests waiting. Decide them first.", code: "OVERRIDE_NOT_ALLOWED" }, { status: 403 });
    }

    const ref = db.collection("colleges").doc(session.collegeId).collection("attendanceRecords").doc(`${session.uid}_${istDateKey(new Date())}`);
    const rec = (await ref.get()).data() as { checkIn?: string; checkOut?: string } | undefined;
    if (!rec?.checkIn) return NextResponse.json({ error: "You must check in before you can check out" }, { status: 409 });
    if (rec.checkOut) return NextResponse.json({ error: "You have already checked out today" }, { status: 409 });

    const items = state.items.map((i) => ({ type: i.type, label: i.label, count: i.count, capped: i.capped }));
    await ref.set({ checkOutBlockerOverride: { reason, atMs: Date.now(), items }, updatedAt: new Date() }, { merge: true });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "CHECK_OUT_BLOCKER_OVERRIDE", performedBy: session.uid, performedByName: session.email || session.uid, targetId: session.uid,
      details: { reason, items },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/check-out-override POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
