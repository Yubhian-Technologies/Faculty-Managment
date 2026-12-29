export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, pageOptions, readJson } from "@/lib/http/collegeRoute";
import { listFormations, raiseFormation } from "@/lib/cells/service";

// Requests to form a cell.
//   GET ?view=mine | inbox | all   mine; waiting for MY decision (HOD / Principal / Vice Principal); everything I oversee
//   POST                            a faculty member asks to form a cell
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "mine";
    if (view !== "mine" && view !== "inbox" && view !== "all") throw new ApprovalError("INVALID", "Unknown view", 400);
    return NextResponse.json({ requests: await listFormations(db, await actingUser(db, session), view, pageOptions(url)) });
  } catch (err) {
    return failure(err, "college/cells/formations GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    return NextResponse.json({ request: await raiseFormation(db, await actingUser(db, session), await readJson(request)) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/cells/formations POST");
  }
}
