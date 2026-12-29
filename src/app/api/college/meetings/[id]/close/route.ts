export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { closeMeeting } from "@/lib/meetings/server";

// POST /api/college/meetings/[id]/close (coordinator or HOD) -> { meeting }
// For a meeting whose minutes are in and has nothing left to review (e.g. no action items). A meeting with action
// items closes by itself when the last one is accepted.

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await closeMeeting(db, session.collegeId, actor, id, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id]/close POST", err);
  }
}
