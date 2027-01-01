// The Late cut-off a self check-in is judged on today. One rule for the check-in route (which decides) and the
// campus-location route (which tells the check-in screen when to ask for a late reason), so the two cannot disagree.
// A day off (holiday / Sunday) is not here: each side already skips lateness for it.

import type { Firestore } from "firebase-admin/firestore";
import { applyPermission, permissionOn } from "@/lib/attendance/attendancePermissionServer";
import { resolveCheckInPermission } from "@/lib/attendance/checkInPermission";
import { lateAfterOn } from "@/lib/attendance/shortPermissionLate";
import { SUSPENDED_LATE_AFTER } from "@/lib/attendance/suspendedDay";
import type { PersonAttendanceSettings } from "@/lib/functionalUnits/attendanceSettings";

export async function checkInCutoff(
  db: Firestore,
  collegeId: string,
  uid: string,
  dateISO: string,
  place: PersonAttendanceSettings,
  day: { leavePart: string | null; suspended: boolean },
) {
  const [permittedCheckInTime, baseLateAfter, standing] = await Promise.all([
    resolveCheckInPermission(db, collegeId, uid, dateISO),
    // The college's own cut-off (Attendance Timings; a unit member: the unit's). On a forenoon-leave day the working
    // day starts at 1 PM, so the cut-off is 1 PM + grace.
    day.leavePart === "FN" ? place.forenoonLateAfter() : place.lateAfter,
    // A standing Attendance Permission (Faculty Attendance > Permissions): Check In By is the day's cut-off.
    permissionOn(db, collegeId, uid, dateISO),
  ]);
  const { lateAfter: standingLateAfter, snapshot } = applyPermission(baseLateAfter, standing);
  // An approved short permission for today also moves the cut-off (lib/attendance/shortPermissionLate.ts).
  const lateAfter = await lateAfterOn(db, collegeId, uid, dateISO, standingLateAfter);
  // A class-work-suspended day (everyone of the college) or an HOD's check-in permission: never Late, whatever the time.
  const neverLate = day.suspended || !!permittedCheckInTime;
  return {
    /** The cut-off stored on a normal day's record. */
    lateAfter,
    /** What the check-in screen compares its clock with. */
    screenLateAfter: neverLate ? SUSPENDED_LATE_AFTER : lateAfter,
    permittedCheckInTime,
    permissionSnapshot: snapshot,
  };
}
