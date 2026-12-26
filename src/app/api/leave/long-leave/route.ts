export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { longLeaves } from "@/lib/leave/longLeaveReplacement";
import { leaveRouteError } from "@/lib/leave/otherGrantRoute";

// Long leaves (over 15 days) of the caller's departments that a replacement can be planned for.
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    return NextResponse.json({ leaves: await longLeaves(getAdminDb(), session) });
  } catch (err) {
    return leaveRouteError(err, "leave/long-leave list GET");
  }
}
