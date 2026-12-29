export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { planMeeting } from "@/lib/meetings/server";

// PUT /api/college/meetings/[id]/plan (HOD) { coordinatorUid, participantUids[], reason? } -> { meeting }
// Sets (or replaces) the coordinator and the faculty who attend. Replacing a coordinator needs a reason; every
// change is kept in meeting.coordinatorHistory with who / when / why. People must be active faculty of the
// meeting's department with a login; someone with unfinished action items can't be removed.

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await planMeeting(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id]/plan PUT", err);
  }
}
