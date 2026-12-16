export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import type { College } from "@/types";

// Read-only: lets faculty/HOD/Principal/Vice Principal see the geofence they
// need to be inside before attempting check-in, without exposing the rest of
// the college record (name, contact details, etc.) that GET /api/admin/colleges
// returns and that only Super Admin/Administration/Finance-type roles can reach.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).get();
    const college = snap.data() as College | undefined;
    // The college's Late cut-off (Attendance Timings), so the check-in screen warns at the right time.
    return NextResponse.json({ campusLocation: college?.campusLocation ?? null, lateAfter: await collegeLateAfter(db, session.collegeId) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/campus-location GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
