export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { paymentErrorResponse } from "@/lib/payments/server";
import { FeeError } from "@/lib/fees/server";
import { academicYearOf, ACADEMIC_YEAR_RE } from "@/lib/fees/rules";
import { feeDashboardFor, feeViewerScope } from "@/lib/fees/dashboardServer";

// Role-wise Fee Dashboard (read only; lib/fees/dashboardServer.ts):
//   Principal / VP = the whole college; HOD = their students (the Fee Permissions rule); class in-charge (faculty) =
//   the students of the sections they are faculty in-charge of. The students are worked out here, never taken from
//   the browser. Online payment outcomes and pending concessions are left out; HOD / in-charge rows are by section.
// GET ?meta=1  -> { kind, sections, academicYear, today }
// GET ?academicYear=&courseKey=&batch=&department=&year=  -> the dashboard (as api/college/fees/dashboard), + kind
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER");
    const db = getAdminDb();
    const scope = await feeViewerScope(db, session);
    const sp = new URL(request.url).searchParams;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    if (sp.get("meta") === "1") {
      return NextResponse.json({ kind: scope.kind, sections: scope.sections.map((s) => s.name), academicYear: academicYearOf(today), today });
    }
    const academicYear = sp.get("academicYear") ?? "";
    if (!ACADEMIC_YEAR_RE.test(academicYear)) throw new FeeError("Select the academic year.");
    if (scope.kind === "INCHARGE" && scope.sections.length === 0) throw new FeeError("You are not the class in-charge of any section.", 403);
    const courseKey = sp.get("courseKey") ?? "", batch = sp.get("batch") ?? "", department = sp.get("department") ?? "", year = Number(sp.get("year") ?? "") || null;
    const d = await feeDashboardFor(db, session.collegeId, { academicYear, courseKey, batch, department, year }, {
      accept: scope.kind === "COLLEGE" ? undefined : scope.accept, limited: true, bySection: scope.kind !== "COLLEGE",
    });
    return NextResponse.json({ ...d, kind: scope.kind });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    return paymentErrorResponse(err, "[college/fees/dashboard/mine GET]");
  }
}
