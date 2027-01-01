export const dynamic = "force-dynamic";

import { SUSPENDED_LATE_AFTER } from "@/lib/attendance/suspendedDay";
import { suspendedRuleOn } from "@/lib/attendance/suspendedDayServer";
import { isOfficeManaged, OFFICE_MANAGED_MESSAGE } from "@/lib/faculty/officeManaged";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { checkCampusGeofence } from "@/lib/attendance/geofence";
import { cleanHolidayReason, dayOffFor, HOLIDAY_WORK_LATE_AFTER, HOLIDAY_WORK_REASON_REQUIRED, type HolidayWork } from "@/lib/attendance/holidayWork";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { attendanceSettingsFor } from "@/lib/functionalUnits/attendanceSettings";
import { lateAfterOn } from "@/lib/attendance/shortPermissionLate";
import { recordLateCheckIn } from "@/lib/leave/lateAttendancePenalty";
import { resolveCheckInPermission } from "@/lib/attendance/checkInPermission";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { verifyAttendanceProof, type AttendanceProofBody } from "@/lib/attendance/attendanceProof";
import { applyPermission, permissionOn } from "@/lib/attendance/attendancePermissionServer";
import { reasonsFor } from "@/lib/attendance/checkInReasons";
import { announceReasons, findMissedDays, readReasonsInTx, reasonSenderOf, writeReasonsInTx } from "@/lib/attendance/checkInReasonsServer";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import type { UserRole } from "@/types";

// Self-attendance check-in. The browser captures a face descriptor and a GPS
// fix; the SERVER does the face comparison against the registered descriptor and
// judges how fresh and precise the capture is (lib/attendance/attendanceProof.ts -
// which also says plainly what a server cannot prove), then re-validates the
// geofence. The client's own "faceVerified" flag and match distance are ignored.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    // India's own wall-clock date/time, not the server process's ambient
    // timezone (commonly UTC on a hosted deployment) - see nowInIndia's own
    // doc-comment. Everything below (which day this is, what time the
    // check-in actually happened, which permission doc to look up) has to
    // agree with what the person doing this literally just experienced.
    const { date, dateISO: docSuffix, timeHHMM: checkIn } = nowInIndia();
    const db = getAdminDb();
    const today = date;
    if (await isOfficeManaged(db, session.collegeId, session)) {
      return NextResponse.json({ error: OFFICE_MANAGED_MESSAGE }, { status: 403 });
    }
    // A day off (Sunday - unless a Working Day override names this role - or a declared holiday, incl. one given to some
    // branches only) is NOT closed: coming in is optional, and a person who does gives a reason and the day is recorded
    // as an Extra Day Worked (lib/attendance/holidayWork.ts). Nobody is required to check in on such a day.
    // On a class-work-suspended day nobody of the college is Late (listed or not, college or Functional Unit
    // timings); a listed person also comes at any time with no day-off reason.
    const { anyTime: suspendedAnyTime, listed: suspended } = await suspendedRuleOn(db, session.collegeId, docSuffix, session.uid);
    const dayOff = suspended ? null : await dayOffFor(db, session.collegeId, date, session.uid, session.role as UserRole);
    // A whole day of approved leave blocks check-in; a half day doesn't - the person checks in for the half they work.
    const leavePart = await approvedLeavePartOn(db, session.collegeId, session.uid, today);
    if (leavePart === "FULL") {
      return NextResponse.json({ error: "You're on approved leave today — attendance cannot be marked." }, { status: 403 });
    }

    const body = (await readJsonBody(request)) as AttendanceProofBody & {
      latitude?: number;
      longitude?: number;
      lateReason?: string;
      holidayWorkReason?: string;
      forgotCheckOutReasons?: Record<string, string>;
    };

    const { latitude, longitude } = body;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return NextResponse.json({ error: "Location is required" }, { status: 400 });
    }
    // The reason for coming in on a day off, asked BEFORE the proof so a phone signature is never used up by this refusal.
    let holidayWork: HolidayWork | null = null;
    if (dayOff) {
      const reason = cleanHolidayReason(body.holidayWorkReason);
      if (!reason) {
        return NextResponse.json(
          { error: `Today is ${dayOff.kind === "SUNDAY" ? "Sunday" : `a holiday (${dayOff.name})`}. Enter a reason (3 to 300 characters) to check in.`, code: HOLIDAY_WORK_REASON_REQUIRED, dayName: dayOff.name },
          { status: 400 },
        );
      }
      holidayWork = { reason, kind: dayOff.kind, name: dayOff.name };
    }
    // A reason for every earlier day (correction window) checked in on and never checked out (lib/attendance/checkInReasons.ts),
    // sent as an attendance regularization - asked BEFORE the proof, so a phone signature is never used up by this refusal.
    const found = await findMissedDays(db, session.collegeId, session.uid, docSuffix);
    // Nobody decides the Principal's days: nothing is asked of them.
    const forgotPerson = found.length > 0 ? await reasonSenderOf(db, session.collegeId, session.uid) : null;
    const missed = forgotPerson ? found : [];
    let forgotReasons: Record<string, string> = {};
    if (missed.length > 0) {
      const given = reasonsFor(missed, body.forgotCheckOutReasons);
      if (!given.ok) {
        return NextResponse.json({ error: given.error, code: "FORGOT_CHECKOUT_REASON_REQUIRED", days: given.missing }, { status: 400 });
      }
      forgotReasons = given.reasons;
    }

    const proof = await verifyAttendanceProof(db, session.collegeId, session.uid, body, Date.now(), request);
    if (!proof.ok) {
      return NextResponse.json({ error: proof.error }, { status: proof.status });
    }

    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Where and when: the college's, or - for a Functional Unit member - the unit's (lib/functionalUnits/attendanceSettings.ts).
    const place = await attendanceSettingsFor(db, session.collegeId, session.uid);
    if (!place.campusLocation) {
      return NextResponse.json({ error: place.areaMissingMessage }, { status: 400 });
    }

    const geofence = checkCampusGeofence(latitude, longitude, place.campusLocation);
    if (!geofence.withinBounds) {
      return NextResponse.json({ error: geofence.message }, { status: 403 });
    }

    const userSnap = await collegeRef.collection("users").doc(session.uid).get();
    const user = userSnap.data() as { name?: string; department?: string } | undefined;

    const recordId = `${session.uid}_${docSuffix}`;
    const recordRef = collegeRef.collection("attendanceRecords").doc(recordId);
    const now = new Date();
    const [permittedCheckInTime, baseLateAfter, standing] = await Promise.all([
      resolveCheckInPermission(db, session.collegeId, session.uid, docSuffix),
      // The college's own cut-off (Attendance Timings; a unit member: the unit's); stored on the record so the day
      // always reads the same. On a forenoon-leave day the working day starts at 1 PM, so the cut-off is 1 PM + grace.
      leavePart === "FN" ? place.forenoonLateAfter() : place.lateAfter,
      // A standing Attendance Permission (Faculty Attendance > Permissions): Check In By is the day's cut-off.
      permissionOn(db, session.collegeId, session.uid, docSuffix),
    ]);
    const { lateAfter: standingLateAfter, snapshot: permissionSnapshot } = applyPermission(baseLateAfter, standing);
    // An approved short permission for today also moves the cut-off (lib/attendance/shortPermissionLate.ts).
    const lateAfter = await lateAfterOn(db, session.collegeId, session.uid, docSuffix, standingLateAfter);
    // No cut-off applies on a day off.
    const late = holidayWork || suspendedAnyTime ? false : isLateCheckIn(checkIn, permittedCheckInTime, lateAfter);
    const lateReason = body.lateReason?.trim();
    if (late && !lateReason) {
      // `code` lets the check-in screen ask for the reason with the face scan it already has.
      return NextResponse.json({ error: "A reason is required when checking in late", code: "LATE_REASON_REQUIRED" }, { status: 400 });
    }

    let pendingReasons: Awaited<ReturnType<typeof readReasonsInTx>> = [];
    let forgotSent: AttendanceRegularization[] = [];
    // Transactional check-then-set so a double-tapped/retried request cannot
    // double-write and double-fire recordLateCheckIn for one physical check-in.
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(recordRef);
        const existing = snap.data() as { checkIn?: string; status?: string } | undefined;
        if (existing?.checkIn) throw new Error("ALREADY_CHECKED_IN");
        if (existing?.status && !["PRESENT"].includes(existing.status)) throw new Error(`ALREADY_MARKED_${existing.status}`);
        // Reads before writes: the missed days still to be sent.
        pendingReasons = forgotPerson ? await readReasonsInTx(tx, db, session.collegeId, session.uid, missed, docSuffix) : [];
        tx.set(recordRef, {
          collegeId: session.collegeId,
          facultyId: session.uid,
          facultyName: user?.name ?? "",
          department: user?.department ?? "",
          date,
          dateKey: docSuffix,
          status: "PRESENT",
          checkIn,
          // A day off has no cut-off: never shown Late anywhere (holidayWork.ts).
          lateAfter: holidayWork ? HOLIDAY_WORK_LATE_AFTER : suspendedAnyTime ? SUSPENDED_LATE_AFTER : lateAfter,
          ...(suspended ? { suspendedDay: suspended.mode } : {}),
          source: "BIOMETRIC",
          checkInLocation: { latitude, longitude },
          // Computed here from the posted descriptor - never the client's own figure.
          ...(proof.distance != null ? { checkInFaceMatchDistance: proof.distance } : {}),
          checkInVerified: true,
          checkInProof: proof.evidence,
          ...(permittedCheckInTime && !suspendedAnyTime ? { permittedCheckInTime } : {}),
          ...(permissionSnapshot ? { attendancePermission: permissionSnapshot } : {}),
          ...(late && lateReason ? { lateReason } : {}),
          ...(holidayWork ? { holidayWork } : {}),
          updatedAt: now,
          ...(snap.exists ? {} : { createdAt: now }),
        }, { merge: true });
        forgotSent = forgotPerson ? writeReasonsInTx(tx, forgotPerson, pendingReasons, forgotReasons, now) : [];
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (msg === "ALREADY_CHECKED_IN") return NextResponse.json({ error: "You have already checked in today" }, { status: 409 });
      if (msg.startsWith("ALREADY_MARKED_")) {
        const st = msg.replace("ALREADY_MARKED_", "");
        return NextResponse.json({ error: `Today is already marked as ${st} — contact your HOD to update this` }, { status: 409 });
      }
      throw e;
    }

    if (forgotPerson && forgotSent.length > 0) await announceReasons(db, session.collegeId, forgotPerson, forgotSent);

    if (holidayWork) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: "HOLIDAY_WORK_CHECKED_IN", performedBy: session.uid, performedByName: user?.name, targetId: recordId,
        details: { date: docSuffix, kind: holidayWork.kind, name: holidayWork.name, reason: holidayWork.reason },
      });
    }

    if (late) {
      try {
        await recordLateCheckIn(db, session.collegeId, session.uid, user?.name ?? "", user?.department ?? "", date);
      } catch (err) {
        const badBody = badBodyResponse(err);
        if (badBody) return badBody;
        // Never fails the check-in itself over a penalty-bookkeeping error -
        // the person is still correctly marked PRESENT either way.
        console.error("[college/attendance/check-in] late-penalty recording failed", err);
      }
    }

    return NextResponse.json({ ok: true, checkIn, ...(forgotSent.length > 0 ? { forgotCheckOutSent: forgotSent.map((r) => r.date) } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/check-in POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
