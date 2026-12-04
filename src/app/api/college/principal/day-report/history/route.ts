export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { rangeError } from "@/lib/dashboard/hodDayReport";
import { loadDayHistory } from "@/lib/dashboard/hodDayReportServer";
import type { DashScope } from "@/lib/dashboard/hodDashboardServer";

// Principal / VP / College Admin > Day Report > History: ?from=&to= (YYYY-MM-DD, at most 31 days), optionally
// &course=&year=&branch= (the dashboard's filter) - one row per day, per faculty and per section of the whole college (or that department), worked out
// from the same day as the Day tab (cached 10 minutes; &fresh=1 recomputes).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const sp = new URL(request.url).searchParams;
    const from = sp.get("from") ?? "", to = sp.get("to") ?? "";
    const problem = rangeError(from, to, nowInIndia().dateISO);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const { who, branch } = filterFrom(sp);
    return NextResponse.json(await loadDayHistory(getAdminDb(), session.collegeId, who, from, to, sp.get("fresh") === "1", branch));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/principal/day-report/history GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

/** ?course=&year=&branch= (the dashboard's filter; the older ?department= = branch). Course or year narrows the
 *  sections themselves (a day of its own); a branch alone narrows a whole-college day (dayForDepartment, cached). */
function filterFrom(sp: URLSearchParams): { who: DashScope; branch: string } {
  const course = (sp.get("course") ?? "").trim();
  const y = Number(sp.get("year"));
  const year = Number.isInteger(y) && y >= 1 && y <= 6 ? y : undefined;
  const branch = (sp.get("branch") ?? sp.get("department") ?? "").trim();
  return { who: course || year ? { kind: "college", filter: { course: course || undefined, year, department: branch || undefined } } : { kind: "college" }, branch };
}
