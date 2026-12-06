export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { addAction } from "@/lib/meetings/server";

// POST /api/college/meetings/[id]/actions (the meeting's coordinator)
//   { title, details?, assigneeUid, deadline, responsibility, mappings?: {label,value}[], linkedItemIds?: string[] } -> 201 { action }
// Maps one action item to a faculty member of the meeting. `mappings` are free label / value pairs the coordinator
// chooses; `linkedItemIds` point at targets / responsibilities saved in the minutes. Open from the meeting day.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await addAction(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ action: outcome.data }, { status: 201 });
  } catch (err) {
    return failure("meetings/[id]/actions POST", err);
  }
}
