export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeable, assertCanArrangeFor, buildRangeOptions } from "@/lib/classAdjustments/bulk";
import { callerOf, errorResponse } from "@/lib/classAdjustments/routeHelpers";

// GET ?facultyId=&from=YYYY-MM-DD&to=YYYY-MM-DD -> { faculty, days: [{ date, periods, noClassReason }] }
// An HOD's view of a faculty member's periods over a range (up to 31 dates a call), each period with the colleagues
// who teach that section and whether they are free. HOD only, only for faculty of the HOD's departments.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    const url = new URL(request.url);
    const facultyId = url.searchParams.get("facultyId") ?? "";
    await assertCanArrangeFor(db, session.collegeId, caller, facultyId);
    const result = await buildRangeOptions(db, session.collegeId, facultyId, url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? "");
    return NextResponse.json({ ...result, days: result.days.map((day) => ({ ...day, periods: arrangeable(caller, day.periods) })) });
  } catch (err) {
    return errorResponse(err, "class-adjustments/options-range GET");
  }
}
