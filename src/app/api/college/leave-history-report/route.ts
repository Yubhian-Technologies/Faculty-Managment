export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { computeMonthlyLeaveSummary } from "@/lib/leave/monthlySummary";
import { resolveReportRoster } from "@/lib/leave/reportRoster";
import { resolveCollegeLocationName } from "@/lib/college/locationName";
import { countHolidaysInRange } from "@/lib/leave/holidaysCount";
import { getISTParts } from "@/lib/attendance/istTime";

interface ReportRow {
  uid: string;
  employeeId: string;
  name: string;
  role: string;
  category: string | null;
  dateOfJoining: Date | null;
  types: Awaited<ReturnType<typeof computeMonthlyLeaveSummary>>["types"];
  lopDays: number;
  otherDays: number;
}

// Monthly leave register: every faculty member and supporting staff member
// with a login, plus per-type days taken this month + opening/closing balance
// (computeMonthlyLeaveSummary). See resolveReportRoster for the
// PRINCIPAL/VICE_PRINCIPAL/COLLEGE_OFFICE vs HOD roster rules.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD", "COLLEGE_STAFF", "LIBRARY");
    const { searchParams } = new URL(request.url);
    const now = getISTParts(); // this month in India, not on the server's UTC clock
    const year = parseInt(searchParams.get("year") ?? String(now.year), 10);
    const month = parseInt(searchParams.get("month") ?? String(now.month), 10);

    const db = getAdminDb();
    const roster = await resolveReportRoster(db, session.collegeId, session, searchParams);
    if ("error" in roster) return NextResponse.json({ error: roster.error }, { status: roster.status });
    const { department, people } = roster;

    const [rows, location, holidaysCount] = await Promise.all([
      Promise.all(
        people.map(async (p): Promise<ReportRow> => {
          const summary = await computeMonthlyLeaveSummary(db, session.collegeId, p.uid, year, month);
          return {
            ...p,
            category: summary.category,
            dateOfJoining: summary.dateOfJoining,
            types: summary.types,
            lopDays: summary.lopDays,
            otherDays: summary.otherDays,
          };
        })
      ),
      resolveCollegeLocationName(db, session.collegeId),
      countHolidaysInRange(db, session.collegeId, new Date(year, month - 1, 1), new Date(year, month, 1)),
    ]);

    return NextResponse.json({ department, rows, location, holidaysCount });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/leave-history-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
