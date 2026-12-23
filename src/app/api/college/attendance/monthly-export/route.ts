export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { resolveDepartmentRoster, resolveCollegeRoster, resolveCollegeStaffUnitRoster, resolveAllCollegeStaffRoster, buildRosterMonthlySummary } from "@/lib/attendance/rosterMonthlyExport";
import { unitLabelForHeadRole, isCollegeStaffUnitHead, COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { getISTParts } from "@/lib/attendance/istTime";

// Department-wide or college-wide monthly CSV data, self-serve (session-
// scoped collegeId) - the multi-person counterpart to /api/college/attendance
// (which fills one person's whole month). HOD is always pinned to their own
// department (their department scope, same as /api/college/attendance/report's
// daily roster - own department + sub-departments); Principal/Vice Principal
// may name any department in their own college, or ask for the whole college.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const { searchParams } = new URL(request.url);
    const nowIST = getISTParts();
    const year = parseInt(searchParams.get("year") ?? String(nowIST.year), 10);
    const month = parseInt(searchParams.get("month") ?? String(nowIST.month), 10);
    const requestedScope = searchParams.get("scope");
    const requestedDepartment = searchParams.get("department")?.trim();

    const db = getAdminDb();

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      // An HOD can now head more than one top-level department at once
      // (scope.ownDepartmentNames) - a plain scope.departmentName here only
      // ever covered the first, silently dropping their other department(s)'
      // rosters from the export.
      const departmentNames = [...scope.ownDepartmentNames, ...scope.childDepartmentNames].filter(Boolean);
      // The department's supporting staff (the Staff Attendance page) instead of its faculty.
      if (requestedScope === "staff") {
        const staffRoster = (await resolveAllCollegeStaffRoster(db, session.collegeId)).filter((m) => departmentNames.includes(m.department));
        const rows = await buildRosterMonthlySummary(db, session.collegeId, staffRoster, year, month);
        return NextResponse.json({ scope: "staff", department: "supporting-staff", rows });
      }
      const roster = await resolveDepartmentRoster(db, session.collegeId, departmentNames);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "department", department: scope.ownDepartmentNames.join(", ") || scope.departmentName, rows });
    }

    // The College Office's college-wide views: faculty export like the Principal's (college or one department),
    // and every supporting staff member of the college (scope=staff).
    if ((session.role === "COLLEGE_OFFICE" || session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") && requestedScope === "staff") {
      const roster = await resolveAllCollegeStaffRoster(db, session.collegeId);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "staff", department: "supporting-staff", rows });
    }
    // `view=college` = sent by the Principal's college-wide report the College Office opens view only (lib/auth/officeView.ts).
    const officeCollegeView = session.role === "COLLEGE_OFFICE" && (requestedScope === "college" || requestedScope === "department" || searchParams.get("view") === "college");
    if (isCollegeStaffUnitHead(session.role) && !officeCollegeView) {
      const roster = await resolveCollegeStaffUnitRoster(db, session.collegeId, session.role);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "unit", department: unitLabelForHeadRole(session.role), rows });
    }

    // PRINCIPAL / VICE_PRINCIPAL
    if (requestedScope === "college") {
      const roster = await resolveCollegeRoster(db, session.collegeId);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "college", rows });
    }

    if (requestedScope === "department") {
      if (!requestedDepartment) {
        return NextResponse.json({ error: "department is required" }, { status: 400 });
      }
      const roster = await resolveDepartmentRoster(db, session.collegeId, [requestedDepartment]);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "department", department: requestedDepartment, rows });
    }

    if (requestedScope === "unit") {
      const requestedUnit = searchParams.get("unit") ?? "";
      if (!isCollegeStaffUnitHead(requestedUnit)) {
        return NextResponse.json({ error: `unit must be one of: ${COLLEGE_STAFF_UNIT_HEAD_ROLES.join(", ")}` }, { status: 400 });
      }
      const roster = await resolveCollegeStaffUnitRoster(db, session.collegeId, requestedUnit);
      const rows = await buildRosterMonthlySummary(db, session.collegeId, roster, year, month);
      return NextResponse.json({ scope: "unit", department: unitLabelForHeadRole(requestedUnit), rows });
    }

    return NextResponse.json({ error: "scope must be 'department', 'unit', or 'college'" }, { status: 400 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/monthly-export GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
