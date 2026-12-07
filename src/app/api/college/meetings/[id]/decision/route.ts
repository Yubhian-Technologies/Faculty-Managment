export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { decideMeeting } from "@/lib/meetings/server";

// POST /api/college/meetings/[id]/decision (Principal / VP; a College Admin acts as the Principal)
//   { decision: "ACCEPT" | "DECLINE" | "PROPOSE", remark?, date?, startTime? } -> { meeting }
// DECLINE and PROPOSE need a remark; PROPOSE also a new date + start time. The first decision wins:
// the second person gets 409 ALREADY_DECIDED.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await decideMeeting(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id]/decision POST", err);
  }
}
