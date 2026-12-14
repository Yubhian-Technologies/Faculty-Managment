export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { dayError } from "@/lib/dashboard/hodDayReport";
import { loadDayReport } from "@/lib/dashboard/hodDayReportServer";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";

// HOD > Day Report: one day of the HOD's department tree (lib/dashboard/hodDayReportServer.ts) - classes and
// attendance by section x period (with class work and how each was posted), students, leave and cover, class
// adjustments and faculty permissions. ?date=YYYY-MM-DD (today or earlier, last 400 days); &fresh=1 recomputes.
// Faculty check-in for the day comes from the existing /api/college/attendance/report?date=.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const sp = new URL(request.url).searchParams;
    // ?years=1 -> the years of study the HOD's sections cover (the Year filter's choices).
    if (sp.get("years") === "1") {
      const { sections } = await scopedSections(getAdminDb(), session.collegeId, { kind: "hod", uid: session.uid });
      return NextResponse.json({ years: [...new Set(sections.map((s) => s.year))].filter(Boolean).sort((a, b) => a - b) });
    }
    const date = sp.get("date") ?? "";
    const problem = dayError(date, nowInIndia().dateISO);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    return NextResponse.json(await loadDayReport(getAdminDb(), session.collegeId, { kind: "hod", uid: session.uid, year: Number(sp.get("year")) || undefined }, date, sp.get("fresh") === "1"));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/hod/day-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
