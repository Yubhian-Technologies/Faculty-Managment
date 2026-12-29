export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { bookSeatsOnce, notifyFoodAvailable } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError, theatreRateLimited } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };

// { seatIds: ["A1", ...] } - the seats are locked on the signed-in student's own name, from the session only.
export async function POST(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const limited = theatreRateLimited("book", session.uid);
    if (limited) return limited;
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as { seatIds?: unknown };
    if (!Array.isArray(body.seatIds)) return NextResponse.json({ error: "Select at least one seat." }, { status: 400 });
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const { tickets, replayed } = await bookSeatsOnce(db, session.collegeId, id, own.student, body.seatIds.map(String), Date.now(), {
      idempotencyKey: request.headers.get("idempotency-key"),
    });
    // A replay is the same answer to the same request: nothing new happened, so nothing new is audited.
    if (!replayed) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: "THEATRE_SEATS_BOOKED", performedBy: session.uid, performedByName: own.student.name, targetId: id,
        details: { seats: tickets.map((t) => t.seatId) },
      });
    }
    if (!replayed) await notifyFoodAvailable(db, session.collegeId, id, session.uid);
    return NextResponse.json(
      { tickets: tickets.map(({ id: tid, seatId, code, showId }) => ({ id: tid, seatId, code, showId })), replayed },
      { status: replayed ? 200 : 201 },
    );
  } catch (err) {
    return theatreError(err, "college/student/me/shows/[id]/book POST");
  }
}
