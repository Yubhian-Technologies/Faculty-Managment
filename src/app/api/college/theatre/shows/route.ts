export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanShowInput } from "@/lib/theatre/rules";
import { createShow, theatreCol, withBookedCounts } from "@/lib/theatre/server";
import { THEATRE_READ_ROLES, THEATRE_WRITE_ROLES, actorNameOf, theatreError } from "@/lib/theatre/http";

export async function GET() {
  try {
    const session = await requireCollegeMember(...THEATRE_READ_ROLES);
    const snap = await theatreCol(getAdminDb(), session.collegeId, "theatreShows").orderBy("startsAtMs", "desc").limit(200).get();
    const shows = await withBookedCounts(getAdminDb(), session.collegeId, snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })));
    return NextResponse.json({ shows });
  } catch (err) {
    return theatreError(err, "college/theatre/shows GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const parsed = cleanShowInput(body ?? {});
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const db = getAdminDb();
    const name = await actorNameOf(db, session.collegeId, session.uid, session.email || "");
    const id = await createShow(db, session.collegeId, parsed.value, { uid: session.uid, name }, Date.now());
    await writeAuditLogSafe(db, session.collegeId, {
      action: "THEATRE_SHOW_CREATED", performedBy: session.uid, performedByName: name, targetId: id,
      details: { movieName: parsed.value.movieName, audience: parsed.value.audience },
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    return theatreError(err, "college/theatre/shows POST");
  }
}
