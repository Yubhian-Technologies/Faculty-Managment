export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { isReportMonth } from "@/lib/monthlyReport/rules";
import { activeDepartments, loadSections, reportsCol, toReport } from "@/lib/monthlyReport/server";

// Monthly Report for the whole college (Principal / VP / College Admin; College Office reads too).
// GET ?month=YYYY-MM -> { sections, departments: [{ id, name, status }], reports (SUBMITTED only) }

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const month = new URL(request.url).searchParams.get("month");
    if (!isReportMonth(month, istDateKey().slice(0, 7))) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    const db = getAdminDb();
    const [{ sections }, departments, snap] = await Promise.all([
      loadSections(db, session.collegeId),
      activeDepartments(db, session.collegeId),
      reportsCol(db, session.collegeId).where("month", "==", month).get(),
    ]);
    const all = snap.docs.map((d) => toReport(d.id, d.data()));
    const byDept = new Map(all.map((r) => [r.departmentId, r]));
    // A department made inactive after it submitted still shows.
    for (const r of all) if (!departments.some((d) => d.id === r.departmentId)) departments.push({ id: r.departmentId, name: r.departmentName });
    const reports = all.filter((r) => r.status === "SUBMITTED").sort((a, b) => a.departmentName.localeCompare(b.departmentName));
    return NextResponse.json({
      sections,
      departments: departments.map((d) => ({ ...d, status: byDept.get(d.id)?.status ?? "NOT_STARTED", submittedAt: byDept.get(d.id)?.submittedAt })),
      reports,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[monthly-reports GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
