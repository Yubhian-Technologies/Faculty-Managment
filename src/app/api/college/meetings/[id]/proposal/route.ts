export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { answerProposal } from "@/lib/meetings/server";

// POST /api/college/meetings/[id]/proposal (HOD) { accept: boolean, reason? } -> { meeting }
// Answers the time the Principal / VP proposed: accept moves the meeting to it, otherwise the request is withdrawn
// (reason required).

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await answerProposal(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data });
  } catch (err) {
    return failure("meetings/[id]/proposal POST", err);
  }
}
