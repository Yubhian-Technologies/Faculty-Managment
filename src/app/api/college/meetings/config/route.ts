export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { loadConfig, saveConfig } from "@/lib/meetings/server";

// GET /api/college/meetings/config -> { types, sections, rev }   (any meeting role: the request form and the minutes read it)
// PUT /api/college/meetings/config (Principal / VP) { types, sections, rev } -> { config }
//   The college's own meeting types (with extra metadata fields) and the sections of the minutes. Defaults apply
//   until saved. A stale `rev` is 409 STALE.

export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER");
    return NextResponse.json(await loadConfig(getAdminDb(), session.collegeId));
  } catch (err) {
    return failure("meetings/config GET", err);
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await saveConfig(db, session.collegeId, actor, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ config: outcome.data });
  } catch (err) {
    return failure("meetings/config PUT", err);
  }
}
