// An APPROVED short permission (permissionRequests) and lateness. The permission's To time is the check-in deadline:
// arriving up to it is not Late, after it is. Only a forenoon permission (From before 1 PM) does this - an afternoon one
// (leaving early, stepping out) must not excuse a late morning. The cut-off is stored on the attendance record, so
// every report follows it.

import type { Firestore } from "firebase-admin/firestore";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { personLateAfter } from "@/lib/functionalUnits/attendanceSettings";
import { reverseLateCheckIn } from "@/lib/leave/lateAttendancePenalty";

export interface PermissionTimes { fromTime?: string; toTime?: string }

/**
 * `base` = the day's cut-off; the latest eligible To time wins, never earlier than `base`. "HH:MM" compares as text.
 * Eligible: From before 13:00, or by the cut-off itself (a forenoon-leave day, whose cut-off is after 1 PM).
 */
export function lateAfterWithPermissions(base: string, permissions: PermissionTimes[]): string {
  return permissions.reduce((cutoff, p) => (
    p.fromTime && p.toTime && (p.fromTime < "13:00" || p.fromTime <= base) && p.toTime > cutoff ? p.toTime : cutoff
  ), base);
}

/** The day's cut-off once the person's approved permissions for that day are counted. A failed read keeps `base`. */
export async function lateAfterOn(db: Firestore, collegeId: string, uid: string, dateISO: string, base: string): Promise<string> {
  try {
    const snap = await db.collection("colleges").doc(collegeId).collection("permissionRequests")
      .where("uid", "==", uid).where("date", "==", dateISO).get();
    const approved = snap.docs.map((d) => d.data() as PermissionTimes & { status?: string }).filter((p) => p.status === "APPROVED");
    return lateAfterWithPermissions(base, approved);
  } catch (err) {
    console.error("[shortPermissionLate] read failed", err);
    return base;
  }
}

/**
 * A permission approved AFTER the person checked in: judge that day again. A day no longer late gets the new cut-off
 * (and `lateExcused`, as for a leave approved after check-in) and its "3 late = 0.5 CL" count is taken back.
 */
export async function excuseLateCheckInByPermission(db: Firestore, collegeId: string, uid: string, dateISO: string): Promise<void> {
  const ref = db.collection("colleges").doc(collegeId).collection("attendanceRecords").doc(`${uid}_${dateISO}`);
  const rec = (await ref.get()).data() as
    { checkIn?: string; source?: string; lateAfter?: string; permittedCheckInTime?: string; lateExcused?: unknown } | undefined;
  if (!rec?.checkIn || rec.lateExcused || !isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter)) return;
  const base = rec.lateAfter ?? await personLateAfter(db, collegeId, uid, dateISO);
  const lateAfter = await lateAfterOn(db, collegeId, uid, dateISO, base);
  if (isLateCheckIn(rec.checkIn, null, lateAfter)) return;
  await ref.update({
    lateAfter,
    lateExcused: { reason: "Permission approved after check-in", at: new Date() },
    updatedAt: new Date(),
  });
  // An imported day is treated as not counted (see lateCountChange), so there is nothing to take back.
  if (rec.source === "IMPORTED") return;
  const [y, m, d] = dateISO.split("-").map(Number);
  await reverseLateCheckIn(db, collegeId, uid, new Date(y, m - 1, d));
}
