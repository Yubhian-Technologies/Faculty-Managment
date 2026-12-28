export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { replacementActions } from "@/lib/leave/longLeaveReplacement";
import { leaveRouteError } from "@/lib/leave/otherGrantRoute";

// Long-leave replacements waiting on the caller (Timetable Incharge of the course and year, HOD, Principal / VP).
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER", "COLLEGE_STAFF");
    return NextResponse.json({ actions: await replacementActions(getAdminDb(), session) });
  } catch (err) {
    return leaveRouteError(err, "leave/replacements GET");
  }
}
