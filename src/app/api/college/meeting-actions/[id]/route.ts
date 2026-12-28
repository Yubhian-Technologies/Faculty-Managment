export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { editAction, removeAction } from "@/lib/meetings/server";

// PATCH  /api/college/meeting-actions/[id] (coordinator or HOD) { title, assigneeUid, deadline, responsibility, ..., rev } -> { action }
//        Only while ASSIGNED or RETURNED; a stale `rev` is 409 STALE.
// DELETE /api/college/meeting-actions/[id] (coordinator or HOD) -> { id }
//        Only before the assignee has submitted anything.

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await editAction(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ action: outcome.data });
  } catch (err) {
    return failure("meeting-actions/[id] PATCH", err);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await removeAction(db, session.collegeId, actor, id, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json(outcome.data);
  } catch (err) {
    return failure("meeting-actions/[id] DELETE", err);
  }
}
