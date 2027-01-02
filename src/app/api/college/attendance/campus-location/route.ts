export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { attendanceSettingsFor } from "@/lib/functionalUnits/attendanceSettings";
import { checkInCutoff } from "@/lib/attendance/checkInCutoff";
import { SUSPENDED_LATE_AFTER } from "@/lib/attendance/suspendedDay";
import { suspendedDayOn } from "@/lib/attendance/suspendedDayServer";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";

// Read-only: lets faculty/HOD/Principal/Vice Principal see the geofence they
// need to be inside before attempting check-in, without exposing the rest of
// the college record (name, contact details, etc.) that GET /api/admin/colleges
// returns and that only Super Admin/Administration/Finance-type roles can reach.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const db = getAdminDb();
    // The college's area and Late cut-off (Attendance Timings), so the check-in screen warns at the right time; a
    // Functional Unit member gets the unit's (`unitName` added, so the screen can say where).
    const { date, dateISO } = nowInIndia();
    const [place, suspendedDay] = await Promise.all([attendanceSettingsFor(db, session.collegeId, session.uid), suspendedDayOn(db, session.collegeId, dateISO)]);
    // The same cut-off check-in judges on, so the screen does not ask for a late reason the server would not. A Class
    // Work Suspended day: nobody is Late, no other read needed. Otherwise forenoon leave and permissions count, and a
    // failed read keeps the college's cut-off, because the map must still show.
    const lateAfter = suspendedDay
      ? SUSPENDED_LATE_AFTER
      : await approvedLeavePartOn(db, session.collegeId, session.uid, date)
        .then((leavePart) => checkInCutoff(db, session.collegeId, session.uid, dateISO, place, { leavePart, suspended: false }))
        .then((c) => c.screenLateAfter)
        .catch((err) => {
          console.error("[college/attendance/campus-location cut-off]", err);
          return place.lateAfter;
        });
    return NextResponse.json({
      campusLocation: place.campusLocation,
      lateAfter,
      ...(place.unit ? { unitName: place.unit.name, areaMissingMessage: place.campusLocation ? undefined : place.areaMissingMessage } : {}),
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/campus-location GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
