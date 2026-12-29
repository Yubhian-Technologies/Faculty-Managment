export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, pageOptions } from "@/lib/http/collegeRoute";
import { listCellEvents, type EventView } from "@/lib/cells/service";

// Cell events.
//   GET ?view=mine | inbox | all | published   I raised; waiting for MY decision (Faculty Head / HOD / Principal); everything I may see;
//   the approved events open to me (whole-college ones, my department's, all of them for an HOD / the Principal)
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "mine";
    if (view !== "mine" && view !== "inbox" && view !== "all" && view !== "published") throw new ApprovalError("INVALID", "Unknown view", 400);
    return NextResponse.json({ requests: await listCellEvents(db, await actingUser(db, session), view as EventView, pageOptions(url)) });
  } catch (err) {
    return failure(err, "college/cells/events GET");
  }
}
