export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure } from "@/lib/meetings/http";
import { getMeetingDetail } from "@/lib/meetings/server";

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
