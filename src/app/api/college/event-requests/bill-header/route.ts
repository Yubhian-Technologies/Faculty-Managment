export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure } from "@/lib/eventRequests/http";
import { travelBillHeader } from "@/lib/eventRequests/service";

// The college name and the signed-in faculty member's designation, so the Travelling Expenses Bill preview shows the real
// header while it is being filled. Read only; the same values are stamped on the bill when the closure is sent.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    return NextResponse.json(await travelBillHeader(getAdminDb(), session.collegeId, session.uid));
  } catch (err) {
    return failure(err, "college/event-requests/bill-header GET");
  }
}
