export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { dayError } from "@/lib/dashboard/hodDayReport";
import { loadDayReport } from "@/lib/dashboard/hodDayReportServer";

// Principal / VP (and the College Admin, who signs in as Principal) > Day Report: one day of the whole college, the
// same report as the HOD's (lib/dashboard/hodDayReportServer.ts). ?date=YYYY-MM-DD (today or earlier, last 400 days);
// &department= narrows it to one department (its sections and faculty); &fresh=1 recomputes. Faculty check-in comes
// from the existing /api/college/attendance/report?date=.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const sp = new URL(request.url).searchParams;
    const date = sp.get("date") ?? "";
    const problem = dayError(date, nowInIndia().dateISO);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const day = await loadDayReport(getAdminDb(), session.collegeId, { kind: "college" }, date, sp.get("fresh") === "1", (sp.get("department") ?? "").trim());
    return NextResponse.json(day);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/principal/day-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
