export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { cancelMeeting } from "@/lib/meetings/server";

// POST /api/college/meetings/[id]/cancel (HOD) { reason } -> { meeting }
// Only before the minutes are submitted and while the meeting has no action items.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await cancelMeeting(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id]/cancel POST", err);
  }
}
