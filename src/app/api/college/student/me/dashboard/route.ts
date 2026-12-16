export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { loadStudentDashboard, type DashboardSkipFlag } from "@/lib/dashboard/studentDashboardServer";

const VALID_SKIP = new Set<DashboardSkipFlag>([
  "midMarks",
  "results",
  "fees",
  "library",
  "permissions",
  "midTimetable",
]);

// Single aggregated student dashboard endpoint: replaces 9 parallel student-portal
// fetches with one authenticated call backed by shared section/college/department
// caches and minimal `.select()` projections.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const rawSkip = (new URL(request.url).searchParams.get("skip") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const skip = new Set<DashboardSkipFlag>(rawSkip.filter((s): s is DashboardSkipFlag => VALID_SKIP.has(s as DashboardSkipFlag)));

    const db = getAdminDb();
    const res = await loadStudentDashboard(db, session.collegeId, session.uid, skip);
    if (res.kind === "password_required") return passwordChangeRequiredResponse();
    return NextResponse.json(res.data);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student/me/dashboard GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

