import { SUSPENDED_LATE_AFTER } from "@/lib/attendance/suspendedDay";
import { suspendedRuleOn } from "@/lib/attendance/suspendedDayServer";
import type { Firestore } from "firebase-admin/firestore";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { recordLateCheckIn, reverseLateCheckIn } from "@/lib/leave/lateAttendancePenalty";
import { resolveCheckInPermission } from "@/lib/attendance/checkInPermission";
import { lateAfterOn } from "@/lib/attendance/shortPermissionLate";
import { applyPermission, permissionOn } from "@/lib/attendance/attendancePermissionServer";
import { personLateAfter } from "@/lib/functionalUnits/attendanceSettings";
import { notify } from "@/lib/notify";
import type { AttendanceRecord } from "@/types";

// Correct Attendance (mark / correct a person's check-in / check-out for a day): the write, shared by
// attendance/manual (HOD, Principal / VP, College Office, unit heads of a college office) and the Functional Units
// head (api/college/functional-units/attendance/correct). The caller has already checked the input, the date window,
// approved leave and that the marker may mark this person. Moved here unchanged from attendance/manual.

export interface ManualMarkInput {
  db: Firestore;
  collegeId: string;
  /** The person's login uid. */
  facultyId: string;
  target: { name?: string; department?: string; role?: string };
  docDate: Date;
  docSuffix: string;
  checkIn?: string;
  checkOut?: string;
  reason: string;
  marker: { uid: string; name: string; /** "Your HOD", "Your unit head (Admission Hub)" ... */ label: string };
  /** The person's own "My Attendance" page, for the notification. */
  attendancePath: string;
  /** Extra audit details (e.g. the unit). */
  auditExtra?: Record<string, unknown>;
}

export type ManualMarkResult =
  | { ok: true; record: AttendanceRecord & { id: string } }
  | { ok: false; status: number; error: string };

export async function writeManualMark(input: ManualMarkInput): Promise<ManualMarkResult> {
  const { db, collegeId, facultyId, target, docDate, docSuffix, checkIn, checkOut, reason, marker } = input;
  const collegeRef = db.collection("colleges").doc(collegeId);
  const recordId = `${facultyId}_${docSuffix}`;
  const recordRef = collegeRef.collection("attendanceRecords").doc(recordId);
  const existingSnap = await recordRef.get();
  const existing = existingSnap.exists ? (existingSnap.data() as AttendanceRecord) : null;
  const now = new Date();

  // A check-out can never be at or before its check-in - compare against
  // whichever value (this request's, or the record's existing one) ends up
  // in effect once this update applies.
  const effectiveCheckIn = checkIn ?? existing?.checkIn;
  const effectiveCheckOut = checkOut ?? existing?.checkOut;
  if (effectiveCheckIn && effectiveCheckOut && effectiveCheckOut <= effectiveCheckIn) {
    return { ok: false, status: 400, error: "Check-out time must be after check-in time" };
  }

  // Snapshotted onto the record whenever checkIn is being set (new or
  // corrected) - see AttendanceRecord.permittedCheckInTime's doc-comment
  // and check-in/route.ts for the same lookup on the live check-in path.
  const permittedCheckInTime = checkIn
    ? await resolveCheckInPermission(db, collegeId, facultyId, docSuffix)
    : null;

  const update: Record<string, unknown> = {
    status: "PRESENT",
    source: "MANUAL",
    markedBy: marker.uid,
    remarks: reason,
    updatedAt: now,
  };
  // The day's Late cut-off: the one already on the record, else the college's Attendance Timings now (a Functional
  // Unit member: the unit's).
  // A first mark of the day reads the person's standing Attendance Permission (its Check In By is the cut-off).
  const existingLateAfter = (existing as { lateAfter?: string } | undefined)?.lateAfter;
  const firstMark = checkIn && !existingLateAfter
    ? applyPermission(await personLateAfter(db, collegeId, facultyId, docSuffix), await permissionOn(db, collegeId, facultyId, docSuffix))
    : null;
  const lateAfter = checkIn
    ? await lateAfterOn(db, collegeId, facultyId, docSuffix, existingLateAfter ?? firstMark!.lateAfter)
    : undefined;
  if (checkIn) {
    update.checkIn = checkIn;
    update.lateAfter = lateAfter;
    // A class-work-suspended day: nobody is Late; a listed person's record also keeps their MUST / MAY.
    const { anyTime, listed } = await suspendedRuleOn(db, collegeId, docSuffix, facultyId);
    if (anyTime) Object.assign(update, { lateAfter: SUSPENDED_LATE_AFTER, ...(listed ? { suspendedDay: listed.mode } : {}) });
    if (firstMark?.snapshot) update.attendancePermission = firstMark.snapshot;
    if (permittedCheckInTime) update.permittedCheckInTime = permittedCheckInTime;
  }
  if (checkOut) update.checkOut = checkOut;

  if (!existing) {
    // create(), not set(): a check-in that landed since the read above must not be replaced.
    const created = await recordRef.create({
      collegeId: collegeId,
      facultyId,
      facultyName: target.name ?? "",
      department: target.department ?? "",
      date: docDate,
      dateKey: docSuffix,
      createdAt: now,
      ...update,
    }).then(() => true, (err: { code?: number }) => {
      if (err.code === 6) return false; // ALREADY_EXISTS
      throw err;
    });
    if (!created) return { ok: false, status: 409, error: "Attendance for this day was just recorded. Refresh and try again." };
    // Only for a brand-new record - this is someone checking in for the
    // first time that day via their HOD/unit head instead of the
    // self-service flow (they couldn't complete it themselves, e.g. off
    // campus), so the same "3 late check-ins -> 0.5 CL" rule the live
    // check-in route enforces (see lib/leave/lateAttendancePenalty.ts)
    // should apply exactly as if they'd checked in themselves. Never
    // A correction of an EXISTING record's time is reconciled below instead
    // (counted once, or taken back with reverseLateCheckIn).
    if (checkIn && isLateCheckIn(checkIn, permittedCheckInTime, lateAfter)) {
      try {
        await recordLateCheckIn(db, collegeId, facultyId, target.name ?? "", target.department ?? "", docDate);
      } catch (err) {
        console.error("[college/attendance/manual] late-penalty recording failed", err);
      }
    }
  } else {
    await recordRef.update(update);
    // A corrected check-in time can change whether the day is late: the "3 late -> 0.5 CL" count follows it (added,
    // or taken back with its deduction). Only a day the count already saw (a self / HOD check-in, never an import,
    // never one a leave already excused) can be taken back, so nothing is counted twice.
    if (checkIn && checkIn !== existing.checkIn) {
      const prev = existing as AttendanceRecord & { lateAfter?: string; permittedCheckInTime?: string; lateExcused?: unknown };
      const wasCounted = !!prev.checkIn && prev.source !== "IMPORTED" && !prev.lateExcused
        && isLateCheckIn(prev.checkIn, prev.permittedCheckInTime, prev.lateAfter);
      const nowLate = isLateCheckIn(checkIn, permittedCheckInTime ?? prev.permittedCheckInTime, lateAfter);
      try {
        if (wasCounted && !nowLate) await reverseLateCheckIn(db, collegeId, facultyId, docDate);
        else if (!wasCounted && nowLate && !prev.lateExcused) await recordLateCheckIn(db, collegeId, facultyId, target.name ?? "", target.department ?? "", docDate);
      } catch (err) {
        console.error("[college/attendance/manual] late-penalty reconciliation failed", err);
      }
    }
  }

  await collegeRef.collection("auditLogs").add({
    collegeId: collegeId,
    action: existing ? "ATTENDANCE_CORRECTED" : "ATTENDANCE_MARKED",
    performedBy: marker.uid,
    performedByName: marker.name,
    targetId: recordId,
    details: { facultyId, facultyName: target.name ?? "", date: docSuffix, checkIn, checkOut, reason, ...(input.auditExtra ?? {}) },
    timestamp: now,
  });

  await notify(
    db, collegeId, facultyId,
    "ATTENDANCE_MANUALLY_MARKED", "Attendance Updated",
    `${marker.label} manually ${existing ? "corrected" : "marked"} your attendance for ${docSuffix}: ${reason}`,
    input.attendancePath
  );

  const updatedSnap = await recordRef.get();
  return { ok: true, record: { ...(updatedSnap.data() as AttendanceRecord), id: recordId } };
}
