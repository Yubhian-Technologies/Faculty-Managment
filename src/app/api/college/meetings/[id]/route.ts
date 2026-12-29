export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { editMeeting, getMeetingDetail } from "@/lib/meetings/server";

// GET /api/college/meetings/[id] -> { meeting, record, actions[], can, config }
// `can` and each action's `can` say what the caller may do right now; the UI shows buttons from them and the
// action routes enforce the same rules. A meeting the caller isn't part of answers 404, the same as a missing one.

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER");
    const { id } = await params;
    const db = getAdminDb();
    const actor = await actorFrom(db, session, session.collegeId);
    return NextResponse.json(await getMeetingDetail(db, session.collegeId, actor, id, ctxNow()));
  } catch (err) {
    return failure("meetings/[id] GET", err);
  }
}

// PATCH /api/college/meetings/[id] (HOD) { title, purpose?, date, startTime, endTime?, mode, venue | link, extra?, agenda[], rev? }
// -> { meeting }. Until the minutes are submitted. A new date / time goes back to the Principal / VP (status Requested).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await editMeeting(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id] PATCH", err);
  }
}
