export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { saveRecord } from "@/lib/meetings/server";

// PUT /api/college/meetings/[id]/record (the meeting's coordinator)
//   { sections: { [sectionKey]: string | string[] | {id,text,ownerUid?,date?}[] }, attendance: { [uid]: PRESENT|ABSENT|EXCUSED }, rev, submit? }
//   -> { meeting, record }
// Autosave-friendly: send the last `rev` you received; a stale one is 409 STALE and nothing is overwritten.
// Opens on the meeting day; `submit: true` needs the required sections and everyone's attendance, then locks the minutes.

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const outcome = await saveRecord(db, session.collegeId, actor, id, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json(outcome.data);
  } catch (err) {
    return failure("meetings/[id]/record PUT", err);
  }
}
