export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { attendanceSettingsFor } from "@/lib/functionalUnits/attendanceSettings";
import { lateAfterOn } from "@/lib/attendance/shortPermissionLate";
import { istDateKey } from "@/lib/attendance/istTime";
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
    const place = await attendanceSettingsFor(db, session.collegeId, session.uid);
    return NextResponse.json({
      campusLocation: place.campusLocation,
      // Today's approved permission counts, so the screen does not ask for a late reason within it.
      lateAfter: await lateAfterOn(db, session.collegeId, session.uid, istDateKey(), place.lateAfter),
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
