export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canHodEditDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { getISTParts } from "@/lib/attendance/istTime";
import { loadIndividualReport } from "@/lib/facultyMonthlyReport/individualServer";

// One faculty member's month, day by day (Faculty Attendance > Monthly Report > a name). HOD: faculty / HODs of their
// own departments (the same people their monthly report lists); Principal / VP: anyone in the college.
export async function GET(request: Request, { params }: { params: Promise<{ uid: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { uid } = await params;
    const { searchParams } = new URL(request.url);
    const now = getISTParts();
    const year = Number(searchParams.get("year") ?? now.year);
    const month = Number(searchParams.get("month") ?? now.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12 || year * 12 + month > now.year * 12 + now.month) {
      return NextResponse.json({ error: "Select the current month or an earlier one." }, { status: 400 });
    }
    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    const u = snap.data() as { name?: string; department?: string; departments?: string[]; role?: string } | undefined;
    if (!snap.exists || !u || (u.role !== "PANEL_MEMBER" && u.role !== "HOD")) {
      return NextResponse.json({ error: "Faculty member not found. The record may have been deleted." }, { status: 404 });
    }
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const names = [u.department ?? "", ...(u.departments ?? [])].filter(Boolean);
      if (!names.some((n) => canHodEditDepartment(scope, n))) {
        return NextResponse.json({ error: "You can only view faculty in your department." }, { status: 403 });
      }
    }
    const report = await loadIndividualReport(db, session.collegeId, { uid, name: u.name ?? "", department: u.department ?? "", role: u.role }, year, month);
    return NextResponse.json(report);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-monthly-report/[uid] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
