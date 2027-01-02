export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadClassWatch } from "@/lib/studentAttendance/classWatch";

// The students below 75% in each subject the signed-in faculty member teaches (faculty dashboard). Read only; always
// resolved from session.uid, so a caller can never ask for someone else's classes.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    return NextResponse.json(await loadClassWatch(getAdminDb(), session.collegeId, session.uid, session.role));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/class-watch GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
