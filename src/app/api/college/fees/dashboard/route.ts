export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireFeesCollector } from "@/lib/fees/http";
import { FeeError } from "@/lib/fees/server";
import { ACADEMIC_YEAR_RE } from "@/lib/fees/rules";
import { feeDashboardFor } from "@/lib/fees/dashboardServer";

// Accounts > Fees > Dashboard (?collegeId), and the College Office's Fees > Dashboard for its OWN college
// (requireFeesCollector - same rule as Collect): GET ?academicYear=&courseKey=&batch=&department=&year= - the year's fee position (raised,
// collected, balance, overdue, by bank account / head / category / class / department / instalment, overdue ageing,
// defaulters), money in by date and mode, and the online payments' outcomes. Read only. lib/fees/dashboardServer.ts
// (the role-wise HOD / class in-charge / Principal view is dashboard/mine).
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requireFeesCollector(db, request);
    const sp = new URL(request.url).searchParams;
    const academicYear = sp.get("academicYear") ?? "";
    if (!ACADEMIC_YEAR_RE.test(academicYear)) throw new FeeError("Select the academic year.");
    const courseKey = sp.get("courseKey") ?? "", batch = sp.get("batch") ?? "", department = sp.get("department") ?? "", year = Number(sp.get("year") ?? "") || null;
    return NextResponse.json(await feeDashboardFor(db, session.collegeId, { academicYear, courseKey, batch, department, year }));
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/dashboard GET]");
  }
}
