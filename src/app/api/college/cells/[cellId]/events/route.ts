export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { raiseCellEvent } from "@/lib/cells/service";

type Ctx = { params: Promise<{ cellId: string }> };

// A coordinator raises a department event, or the Faculty Head a whole-college event, for this cell. Which one the login may
// raise is read from the cell, never taken from the browser.
export async function POST(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { cellId } = await params;
    return NextResponse.json({ request: await raiseCellEvent(db, await actingUser(db, session), cellId, await readJson(request)) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/cells/[cellId]/events POST");
  }
}
