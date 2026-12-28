export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanShowInput } from "@/lib/theatre/rules";
import { allowEntry, countBooked, delayShow, setShowStatus, theatreCol, updateShow } from "@/lib/theatre/server";
import { THEATRE_READ_ROLES, THEATRE_WRITE_ROLES, actorNameOf, theatreError } from "@/lib/theatre/http";
import type { ShowStatus } from "@/types/theatre";

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "Show not found. It may have been deleted.";

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_READ_ROLES);
    const { id } = await params;
    const db = getAdminDb();
    const showSnap = await theatreCol(db, session.collegeId, "theatreShows").doc(id).get();
    if (!showSnap.exists) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    const tickets = await theatreCol(db, session.collegeId, "theatreTickets").where("showId", "==", id).get();
    // A ticket's id IS its QR text. Only the people who run the door (who cancel tickets by id) get it; the Principal / Vice Principal
    // see who sits where, never something that could be copied to walk in on somebody else's seat. Nobody gets the separate `code` field.
    const canRunDoor = (THEATRE_WRITE_ROLES as readonly string[]).includes(session.role);
    const list = tickets.docs.map((d) => {
      const { studentUid: _u, code: _c, ...t } = d.data() as Record<string, unknown>;
      void _u; void _c;
      return canRunDoor ? { ...t, id: d.id } : { ...t, id: `seat-${String(t.seatId ?? d.id.slice(0, 6))}` };
    });
    return NextResponse.json({ show: { ...showSnap.data(), id, bookedCount: await countBooked(db, session.collegeId, id) }, tickets: list });
  } catch (err) {
    return theatreError(err, "college/theatre/shows/[id] GET");
  }
}

// { action: "STATUS", status } or the whole show form (edit).
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const db = getAdminDb();
    const name = await actorNameOf(db, session.collegeId, session.uid, session.email || "");
    if (body.action === "ALLOW_ENTRY") {
      await allowEntry(db, session.collegeId, id, Date.now());
      await writeAuditLogSafe(db, session.collegeId, {
        action: "THEATRE_ENTRY_ALLOWED", performedBy: session.uid, performedByName: name, targetId: id, details: {},
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "DELAY") {
      const r = await delayShow(db, session.collegeId, id, Number(body.minutes), String(body.reason ?? ""), Date.now());
      await writeAuditLogSafe(db, session.collegeId, {
        action: "THEATRE_SHOW_DELAYED", performedBy: session.uid, performedByName: name, targetId: id, details: { minutes: Number(body.minutes), ...r },
      });
      return NextResponse.json({ ok: true, ...r });
    }
    if (body.action === "STATUS") {
      const to = body.status as ShowStatus;
      if (!["OPEN", "CLOSED", "CANCELLED"].includes(to)) return NextResponse.json({ error: "Select a valid status." }, { status: 400 });
      const r = await setShowStatus(db, session.collegeId, id, to, Date.now(), { checkReady: true });
      await writeAuditLogSafe(db, session.collegeId, {
        action: `THEATRE_SHOW_${to}`, performedBy: session.uid, performedByName: name, targetId: id, details: { ...r },
      });
      return NextResponse.json({ ok: true, ...r });
    }
    const parsed = cleanShowInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    await updateShow(db, session.collegeId, id, parsed.value);
    await writeAuditLogSafe(db, session.collegeId, {
      action: "THEATRE_SHOW_EDITED", performedBy: session.uid, performedByName: name, targetId: id, details: { movieName: parsed.value.movieName },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/theatre/shows/[id] PATCH");
  }
}
