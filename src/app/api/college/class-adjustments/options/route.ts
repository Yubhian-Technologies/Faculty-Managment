export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildOptions } from "@/lib/classAdjustments/server";
import { arrangeable, assertCanArrangeFor } from "@/lib/classAdjustments/bulk";
import { callerOf, errorResponse } from "@/lib/classAdjustments/routeHelpers";

// GET ?date=YYYY-MM-DD[&facultyId=] -> the faculty member's periods that day, each with the colleagues who teach
// that section (free or busy) and, for a swap, the colleague's periods in sections the faculty member teaches.
// `facultyId` of someone else: an HOD (their departments) or a class in-charge (faculty teaching their class, that class's periods only).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    const url = new URL(request.url);
    const date = url.searchParams.get("date") ?? "";
    const asked = url.searchParams.get("facultyId") ?? "";
    let facultyId = caller.facultyId;
    if (asked && asked !== caller.facultyId) {
      await assertCanArrangeFor(db, session.collegeId, caller, asked);
      facultyId = asked;
    }
    // An HOD looking at someone else's day has no limit on how far ahead; a faculty member's own request keeps it.
    const { requester, periods, noClassReason } = await buildOptions(db, session.collegeId, facultyId, date, { noLimit: facultyId !== caller.facultyId, shared: true });
    return NextResponse.json({ date, faculty: { id: requester.id, name: requester.name }, periods: facultyId === caller.facultyId ? periods : arrangeable(caller, periods), noClassReason: noClassReason ?? null });
  } catch (err) {
    return errorResponse(err, "class-adjustments/options GET");
  }
}
