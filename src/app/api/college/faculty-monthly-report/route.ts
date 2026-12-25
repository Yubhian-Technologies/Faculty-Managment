export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { getISTParts } from "@/lib/attendance/istTime";
import { resolveCollegeRoster, resolveDepartmentRoster, type ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import { loadFacultyMonthlyReport } from "@/lib/facultyMonthlyReport/server";
import { loadAttendanceRegister } from "@/lib/facultyMonthlyReport/registerServer";

const REPORT_ROLES: ExportRosterMember["role"][] = ["PANEL_MEMBER", "HOD"];

// Faculty Monthly Report (Attendance Reports > Faculty > Monthly Report): one row per faculty member for a month -
// attendance, leave, permissions and classes posted. HOD: their own department(s) (own + sub-departments, the same
// scope as their Faculty Attendance report). Principal / VP (a College Admin is a Principal here): any department or the
// whole college. GET ?meta=1 = the departments the caller may pick; GET ?year&month[&department] = the report;
// add &view=register for the Attendance Register (an FN and an AN mark per person per day, same people and scope).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { searchParams } = new URL(request.url);
    const isHod = session.role === "HOD";

    let allowed: string[] = [];
    if (isHod) {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      allowed = Array.from(new Set([...scope.ownDepartmentNames, ...scope.childDepartmentNames].filter(Boolean)));
    } else {
      const snap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
      allowed = snap.docs.map((d) => String(d.get("name") ?? "")).filter(Boolean).sort((a, b) => a.localeCompare(b));
    }
    if (searchParams.get("meta") === "1") return NextResponse.json({ departments: allowed, canPickAll: !isHod });

    const now = getISTParts();
    const year = Number(searchParams.get("year") ?? now.year);
    const month = Number(searchParams.get("month") ?? now.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: "Select a month." }, { status: 400 });
    }
    // Months that have not started have nothing to report.
    if (year * 12 + month > now.year * 12 + now.month) return NextResponse.json({ error: "Select the current month or an earlier one." }, { status: 400 });

    const department = searchParams.get("department")?.trim() ?? "";
    if (department && !allowed.includes(department)) {
      return NextResponse.json({ error: "That department is not in your scope." }, { status: 403 });
    }
    let roster: ExportRosterMember[];
    if (department) roster = await resolveDepartmentRoster(db, session.collegeId, [department]);
    else if (isHod) roster = await resolveDepartmentRoster(db, session.collegeId, allowed);
    else roster = (await resolveCollegeRoster(db, session.collegeId)).filter((m) => REPORT_ROLES.includes(m.role));
    roster = roster.filter((m) => REPORT_ROLES.includes(m.role));
    // An HOD's own row is part of their department's report; nobody is listed twice.
    roster = Array.from(new Map(roster.map((m) => [m.uid, m])).values());

    if (searchParams.get("view") === "register") {
      return NextResponse.json(await loadAttendanceRegister(db, session.collegeId, roster, year, month));
    }
    const result = await loadFacultyMonthlyReport(db, session.collegeId, roster, year, month);
    return NextResponse.json({ year, month, department: department || (isHod ? allowed.join(", ") : "All Departments"), ...result });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-monthly-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
