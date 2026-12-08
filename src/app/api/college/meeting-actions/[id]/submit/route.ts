export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { submitAction } from "@/lib/meetings/server";

// POST /api/college/meeting-actions/[id]/submit (the assignee) { summary } -> { action }
// The faculty member's summary of the work, any time after the item is assigned (after the deadline it is stamped
// late, not refused). Also used to resubmit after the coordinator / HOD returned it with a remark.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await submitAction(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ action: outcome.data });
  } catch (err) {
    return failure("meeting-actions/[id]/submit POST", err);
  }
}
