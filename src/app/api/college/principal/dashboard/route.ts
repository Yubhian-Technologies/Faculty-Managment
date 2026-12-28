export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadDashDay, loadDashSemester, loadDashToday } from "@/lib/dashboard/hodDashboardServer";
import { pastDashboardDay } from "@/lib/dashboard/dashboardDate";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { loadDashFilters, loadDashInsights, loadFacultyMonth } from "@/lib/dashboard/principalDashboardServer";

// Principal / VP (and the College Admin, who signs in as Principal) dashboard figures for the whole college.
//   ?part=today        classes, student attendance today, on leave today, per department (kept 60 s); &date= a past day
//   ?part=semester     trend, shortage (per department and subject), latest results (kept 10 minutes; &fresh=1)
//   ?part=facultyMonth faculty attendance this month by department (kept 10 minutes)
//   ?part=filters      the Course / Year / Branch choices: every (course, year, branch) that has a section
//   ?part=insights     Mid marks entry, syllabus status, attendance posting this week, leave this month (10 minutes)
// today, semester and insights take an optional filter: &course=<Course name>&year=<n>&branch=<department> (none = whole college).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const { searchParams } = new URL(request.url);
    const part = searchParams.get("part");
    const db = getAdminDb();
    const yearNum = Number(searchParams.get("year"));
    const filter = {
      course: (searchParams.get("course") ?? "").trim() || undefined,
      year: Number.isInteger(yearNum) && yearNum >= 1 && yearNum <= 6 ? yearNum : undefined,
      department: (searchParams.get("branch") ?? "").trim() || undefined,
    };
    const who = { kind: "college" as const, filter };
    if (part === "today") {
      // &date=YYYY-MM-DD: a past day's figures (the dashboard's date box), complete, kept 10 minutes; else today, live.
      const past = pastDashboardDay(searchParams.get("date"), nowInIndia().dateISO);
      return NextResponse.json(past ? await loadDashDay(db, session.collegeId, who, past) : await loadDashToday(db, session.collegeId, who));
    }
    if (part === "semester") return NextResponse.json(await loadDashSemester(db, session.collegeId, who, searchParams.get("fresh") === "1"));
    if (part === "filters") return NextResponse.json(await loadDashFilters(db, session.collegeId));
    if (part === "insights") return NextResponse.json(await loadDashInsights(db, session.collegeId, filter));
    if (part === "facultyMonth") return NextResponse.json(await loadFacultyMonth(db, session.collegeId));
    return NextResponse.json({ error: "Select what to load (today, semester, facultyMonth, filters or insights)." }, { status: 400 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/principal/dashboard GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
