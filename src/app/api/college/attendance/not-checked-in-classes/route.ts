export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { loadNotCheckedInClasses } from "@/lib/attendance/notCheckedInClassesServer";

// GET = teachers of the caller's classes (class in-charge: their sections; HOD: the department's) who haven't checked
// in today after the late cut-off and still have a class to come - lib/attendance/notCheckedInClassesServer.ts.
// ?fresh=1 skips the 60 s cache.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    return NextResponse.json(await loadNotCheckedInClasses(getAdminDb(), session.collegeId, { uid: session.uid, role: session.role }, fresh));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/not-checked-in-classes GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
