export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { deliverBlockReason, theatreCol } from "@/lib/theatre/server";
import type { TheatreFoodOrder, TheatreShow, TheatreTicket } from "@/types/theatre";
import { THEATRE_READ_ROLES, theatreError } from "@/lib/theatre/http";

// ?showId= narrows to one show; otherwise the newest 300 orders.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_READ_ROLES);
    const showId = new URL(request.url).searchParams.get("showId");
    const col = theatreCol(getAdminDb(), session.collegeId, "theatreFoodOrders");
    const snap = await (showId ? col.where("showId", "==", showId) : col).orderBy("createdAtMs", "desc").limit(300).get();
    const db = getAdminDb();
    const orders = snap.docs.map((d) => ({ ...(d.data() as TheatreFoodOrder), id: d.id }));
    // For each order still to deliver: can it be handed over yet (student scanned in, show started)?
    const waiting = orders.filter((o) => o.status === "PLACED" || o.status === "PREPARING");
    const ticketIds = [...new Set(waiting.map((o) => o.ticketId))], showIds = [...new Set(waiting.map((o) => o.showId))];
    const [tickets, shows] = await Promise.all([
      Promise.all(ticketIds.map((id) => theatreCol(db, session.collegeId, "theatreTickets").doc(id).get())),
      Promise.all(showIds.map((id) => theatreCol(db, session.collegeId, "theatreShows").doc(id).get())),
    ]);
    const ticketStatus = new Map(tickets.map((t) => [t.id, t.exists ? (t.data() as TheatreTicket).status : undefined]));
    const showOf = new Map(shows.map((s) => [s.id, s.exists ? (s.data() as TheatreShow) : null]));
    const now = Date.now();
    return NextResponse.json({
      orders: orders.map((o) => (o.status === "PLACED" || o.status === "PREPARING"
        ? { ...o, deliverBlocked: deliverBlockReason(ticketStatus.get(o.ticketId), showOf.get(o.showId) ?? null, now) }
        : o)),
    });
  } catch (err) {
    return theatreError(err, "college/theatre/food-orders GET");
  }
}
