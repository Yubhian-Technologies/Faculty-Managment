export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cancelTicket } from "@/lib/theatre/server";
import { THEATRE_WRITE_ROLES, actorNameOf, theatreError } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };

// Admin cancels a ticket (frees the seat).
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const { id } = await params;
    const db = getAdminDb();
    await cancelTicket(db, session.collegeId, id, { admin: true }, Date.now());
    const name = await actorNameOf(db, session.collegeId, session.uid, session.email || "");
    await writeAuditLogSafe(db, session.collegeId, { action: "THEATRE_TICKET_CANCELLED", performedBy: session.uid, performedByName: name, targetId: id, details: {} });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/theatre/tickets/[id] DELETE");
  }
}
