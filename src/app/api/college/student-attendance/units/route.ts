export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadSyllabus } from "@/lib/subjects/syllabusServer";

// The units a faculty member can pick as "Unit Covered" on Mark Attendance: the subject's syllabus units.
// A subject with no syllabus (or none with units) answers an empty list, and the page then does not ask.
// Read only.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const subjectId = (new URL(request.url).searchParams.get("subjectId") ?? "").trim();
    if (!subjectId) return NextResponse.json({ units: [] });
    const syllabus = await loadSyllabus(getAdminDb(), session.collegeId, subjectId);
    const units = (syllabus?.units ?? []).map((u) => ({ no: u.no, title: u.title ?? "" })).filter((u) => Number.isInteger(u.no) && u.no > 0);
    return NextResponse.json({ units });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/units GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
