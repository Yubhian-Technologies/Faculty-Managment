export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadAttendanceWatch } from "@/lib/mentoring/attendanceWatch";
import { mentoringErrorResponse } from "@/lib/mentoring/http";

// The signed-in counsellor's counselees who are absent today or below 75% (faculty dashboard). Read only; always
// resolved from session.uid, so a caller can never ask for someone else's counselees.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    return NextResponse.json(await loadAttendanceWatch(getAdminDb(), session.collegeId, session.uid));
  } catch (err) {
    return mentoringErrorResponse(err, "[college/counselling/attendance-watch GET]");
  }
}
