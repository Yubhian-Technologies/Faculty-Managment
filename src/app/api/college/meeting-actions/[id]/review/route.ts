export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { reviewAction } from "@/lib/meetings/server";

// POST /api/college/meeting-actions/[id]/review (the meeting's coordinator or HOD)
//   { decision: "ACCEPT" | "RETURN", remark?, rev } -> { action }
// RETURN needs a remark and sends the item back to the assignee to revise and resubmit. `rev` is the item's revision
// the reviewer was looking at: if the assignee resubmitted meanwhile it is 409 STALE. Accepting the last open item
// closes the meeting.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await reviewAction(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ action: outcome.data });
  } catch (err) {
    return failure("meeting-actions/[id]/review POST", err);
  }
}
