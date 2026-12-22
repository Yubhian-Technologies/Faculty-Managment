export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { isReportMonth } from "@/lib/monthlyReport/rules";
import { loadAutoPoints } from "@/lib/monthlyReport/autoServer";

// The automatic points of one department's Monthly Report, read live.
// GET ?month=YYYY-MM&departmentId= -> { points }. HOD: only a department they head;
// Principal / VP / College Admin / College Office: any department.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const url = new URL(request.url);
    const month = url.searchParams.get("month");
    const departmentId = url.searchParams.get("departmentId") ?? "";
    if (!isReportMonth(month, istDateKey().slice(0, 7))) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    if (!departmentId || departmentId.includes("/")) return NextResponse.json({ error: "Select a department." }, { status: 400 });
    const db = getAdminDb();
    let name = "";
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
      const index = scope.ownDepartmentIds.indexOf(departmentId);
      if (index < 0) return NextResponse.json({ error: "You can see the report only for a department you head." }, { status: 403 });
      name = scope.ownDepartmentNames[index] ?? "";
    } else {
      const doc = await db.collection("colleges").doc(session.collegeId).collection("departments").doc(departmentId).get();
      name = String(doc.data()?.name ?? "").trim();
    }
    if (!name) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    return NextResponse.json({ points: await loadAutoPoints(db, session.collegeId, { id: departmentId, name }, month) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[monthly-reports/auto GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
