export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { isReportMonth } from "@/lib/monthlyReport/rules";
import { loadSections, reportId, reportsCol, toReport } from "@/lib/monthlyReport/server";

// The HOD's own Monthly Reports: one per department they head.
// GET ?month=YYYY-MM -> { sections, departments: [{ id, name }], reports }

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const month = new URL(request.url).searchParams.get("month");
    if (!isReportMonth(month, istDateKey().slice(0, 7))) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    const db = getAdminDb();
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
    const departments = scope.ownDepartmentIds.map((id, i) => ({ id, name: scope.ownDepartmentNames[i] ?? "" }));
    const [{ sections }, docs] = await Promise.all([
      loadSections(db, session.collegeId),
      Promise.all(departments.map((d) => reportsCol(db, session.collegeId).doc(reportId(month, d.id)).get())),
    ]);
    const reports = docs.filter((d) => d.exists).map((d) => toReport(d.id, d.data()!));
    return NextResponse.json({ sections, departments, reports });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[monthly-reports/mine GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
