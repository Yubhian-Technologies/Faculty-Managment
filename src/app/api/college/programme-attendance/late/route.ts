export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { programmeErrorResponse } from "@/lib/programmes/access";
import { missedProgrammePeriods } from "@/lib/programmes/missed";

// The caller's missed Honors / Minor periods. Posting one goes through open-elective-attendance with a reason.
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const db = getAdminDb();
    const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
    if (!facultyMemberId) return NextResponse.json({ days: 0, periods: [] });
    return NextResponse.json(await missedProgrammePeriods(db, session.collegeId, { uid: session.uid, facultyMemberId }));
  } catch (err) {
    return programmeErrorResponse(err, "[programme-attendance/late GET]");
  }
}
