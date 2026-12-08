export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { scanTicket } from "@/lib/theatre/server";
import { THEATRE_WRITE_ROLES, actorNameOf, theatreError } from "@/lib/theatre/http";

// { showId, code }: the show open on the scanner decides what is valid - a QR from any other show is refused.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const body = ((await readJsonBody(request)) ?? {}) as { showId?: string; code?: string };
    if (!body.showId) return NextResponse.json({ error: "Select the show you are scanning for." }, { status: 400 });
    const db = getAdminDb();
    const name = await actorNameOf(db, session.collegeId, session.uid, session.email || "");
    const result = await scanTicket(db, session.collegeId, String(body.code ?? ""), body.showId, { uid: session.uid, name }, Date.now());
    if (result.ok) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: "THEATRE_TICKET_SCANNED", performedBy: session.uid, performedByName: name, targetId: body.showId,
        details: { seatId: result.ticket?.seatId, rollNumber: result.ticket?.rollNumber },
      });
    }
    return NextResponse.json(result);
  } catch (err) {
    return theatreError(err, "college/theatre/scan POST");
  }
}
