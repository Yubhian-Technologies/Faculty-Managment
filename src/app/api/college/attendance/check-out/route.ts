export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { checkCampusGeofence } from "@/lib/attendance/geofence";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { verifyAttendanceProof, type AttendanceProofBody } from "@/lib/attendance/attendanceProof";
import { earlyCheckOutState } from "@/lib/attendance/earlyCheckOutServer";
import { CLASSES_LEFT_MESSAGE, EARLY_REASON_MESSAGE, needsPermission, permissionNeededMessage } from "@/lib/attendance/earlyCheckOut";
import { checkOutClasses } from "@/lib/attendance/checkInRuleServer";
import { CLASSES_NOT_MARKED_MESSAGE } from "@/lib/attendance/checkInRule";
import { attendanceSettingsFor } from "@/lib/functionalUnits/attendanceSettings";
import { checkOutBlockerState, mustWait } from "@/lib/checkOutBlockers/server";
import { PENDING_APPROVALS_MESSAGE } from "@/lib/checkOutBlockers/rules";
import type { SourceContext } from "@/lib/checkOutBlockers/sources";

const ROLES = ["PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;

// GET: where today's check-out stands - before the college's End Time (Attendance Timings) it needs an approved
// permission, and a faculty member's classes still left must each be adjusted or covered by a permission first
// (lib/attendance/earlyCheckOut.ts). The page asks this before opening the face / phone check, and POST re-checks.
// `blockers`: requests waiting for the person's own decision, when the college blocks check-out on them
// (lib/checkOutBlockers, Super Admin > Colleges > Features).

/** Who is checking out, for the pending-approvals check. */
function blockerContext(session: { collegeId: string; uid: string; email?: string; role: string; roles?: readonly string[] }): SourceContext {
  return { collegeId: session.collegeId, uid: session.uid, name: session.email || session.uid, role: session.role, roles: session.roles?.length ? session.roles : [session.role] };
}

export async function GET() {
  try {
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    const state = await earlyCheckOutState(db, session.collegeId, session.uid, session.role);
    const classes = await checkOutClasses(db, session.collegeId, { uid: session.uid, role: session.role }, new Set(state.periods.map((p) => p.slotId)));
    const blockers = await checkOutBlockerState(db, blockerContext(session), async () =>
      (await db.collection("colleges").doc(session.collegeId).collection("attendanceRecords").doc(`${session.uid}_${todayDocSuffix()}`).get()).data());
    return NextResponse.json({ ...state, toMark: classes?.toMark ?? [], notAsked: classes?.notAsked ?? [], blockers });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/check-out GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

function todayDocSuffix(): string {
  return istDateKey(new Date());
}

function currentTimeHHMM(): string {
  return istTimeHHMM(new Date());
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as AttendanceProofBody & {
      latitude?: number;
      longitude?: number;
      earlyReason?: string;
    };

    const { latitude, longitude } = body;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return NextResponse.json({ error: "Location is required" }, { status: 400 });
    }

    const db = getAdminDb();
    // Requests waiting for the person's own decision (when the college blocks on them): first, and before the proof like
    // the rest. A "check out anyway" already recorded for today (check-out-override) lets it through.
    const recordRef0 = db.collection("colleges").doc(session.collegeId).collection("attendanceRecords").doc(`${session.uid}_${todayDocSuffix()}`);
    const blockers = await checkOutBlockerState(db, blockerContext(session), async () => (await recordRef0.get()).data());
    if (mustWait(blockers)) {
      return NextResponse.json({ error: PENDING_APPROVALS_MESSAGE, code: "PENDING_APPROVALS", blockers }, { status: 409 });
    }
    // Early check-out: checked before the face / phone proof, so a refusal never uses up a one-time passkey challenge.
    const early = await earlyCheckOutState(db, session.collegeId, session.uid, session.role);
    const earlyReason = typeof body.earlyReason === "string" ? body.earlyReason.trim().slice(0, 500) : "";
    if (early.early) {
      if (early.uncovered.length > 0) {
        return NextResponse.json({ error: CLASSES_LEFT_MESSAGE, code: "CLASSES_LEFT", state: early }, { status: 409 });
      }
      if (needsPermission(early)) {
        return NextResponse.json({ error: permissionNeededMessage(early.closingTime), code: "PERMISSION_NEEDED", state: early }, { status: 409 });
      }
      if (early.holidayWork && !earlyReason && !early.permission && !early.approved) {
        return NextResponse.json({ error: EARLY_REASON_MESSAGE, code: "EARLY_REASON_NEEDED", state: early }, { status: 409 });
      }
    }
    // Check-in for classes (per college, lib/attendance/checkInRule.ts): every class of today that has started must be
    // marked first. Also before the proof, for the same reason.
    const classes = await checkOutClasses(db, session.collegeId, { uid: session.uid, role: session.role }, new Set(early.periods.map((p) => p.slotId)));
    if (classes && classes.toMark.length > 0) {
      return NextResponse.json({ error: CLASSES_NOT_MARKED_MESSAGE, code: "CLASSES_NOT_MARKED", state: { ...early, toMark: classes.toMark, notAsked: classes.notAsked } }, { status: 409 });
    }
    // The server compares the posted face descriptor with the registered one
    // itself (see lib/attendance/attendanceProof.ts); the client's own
    // "faceVerified" flag and distance are ignored.
    const proof = await verifyAttendanceProof(db, session.collegeId, session.uid, body, Date.now(), request);
    if (!proof.ok) {
      return NextResponse.json({ error: proof.error }, { status: proof.status });
    }
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // The college's area, or - for a Functional Unit member - the unit's (lib/functionalUnits/attendanceSettings.ts).
    const place = await attendanceSettingsFor(db, session.collegeId, session.uid);
    if (!place.campusLocation) {
      return NextResponse.json({ error: place.areaMissingMessage }, { status: 400 });
    }

    const geofence = checkCampusGeofence(latitude, longitude, place.campusLocation);
    if (!geofence.withinBounds) {
      return NextResponse.json({ error: geofence.message }, { status: 403 });
    }

    const recordId = `${session.uid}_${todayDocSuffix()}`;
    const recordRef = collegeRef.collection("attendanceRecords").doc(recordId);
    const existingSnap = await recordRef.get();
    if (!existingSnap.exists || !(existingSnap.data() as { checkIn?: string }).checkIn) {
      return NextResponse.json({ error: "You must check in before you can check out" }, { status: 409 });
    }
    if ((existingSnap.data() as { checkOut?: string }).checkOut) {
      return NextResponse.json({ error: "You have already checked out today" }, { status: 409 });
    }

    await recordRef.set({
      checkOut: currentTimeHHMM(),
      checkOutLocation: { latitude, longitude },
      ...(proof.distance != null ? { checkOutFaceMatchDistance: proof.distance } : {}),
      checkOutVerified: true,
      checkOutProof: proof.evidence,
      ...(early.early ? {
        earlyCheckOut: {
          reason: earlyReason || (early.permission ? `Permission to leave from ${early.permission.checkOutFrom}: ${early.permission.reason ?? ""}`.trim() : `Permission: ${early.approved?.reason ?? ""}`.trim()),
          closingTime: early.closingTime,
          ...(early.permission ? { attendancePermissionId: early.permission.id } : {}),
          ...(early.permissionIds.length || early.approved ? { permissionIds: [...new Set([...early.permissionIds, ...(early.approved ? [early.approved.id] : [])])] } : {}),
          ...(early.pendingAdjustmentIds.length ? { adjustmentIds: early.pendingAdjustmentIds } : {}),
          ...(early.periods.length ? { periods: early.periods.map((p) => ({ periodNumber: p.periodNumber, startTime: p.startTime, endTime: p.endTime, subjectName: p.subjectName, coveredBy: p.coveredBy ?? null })) } : {}),
        },
      } : {}),
      // Classes of today left unposted that check-out did not ask for (ended before the check-in, closed ...) - for the HOD.
      ...(classes?.notAsked.length ? { classesNotPostedAtCheckOut: classes.notAsked.map((c) => ({ periodNumber: c.periodNumber, startTime: c.startTime, endTime: c.endTime, subjectName: c.subjectName, sectionName: c.sectionName, why: c.why })) } : {}),
      updatedAt: new Date(),
    }, { merge: true });

    return NextResponse.json({ ok: true, checkOut: currentTimeHHMM() });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/check-out POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
