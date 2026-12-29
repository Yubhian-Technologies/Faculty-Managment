export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cancelDeadline, canCancelTicket, foodOpensAt, foodWindowOpen } from "@/lib/theatre/rules";
import { releaseIneligibleTickets, theatreCol } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";
import type { TheatreShow, TheatreTicket } from "@/types/theatre";

// The student's own tickets (with the QR text = the ticket code) and their show details.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    if (!own.eligibility.ok) {
      await releaseIneligibleTickets(db, session.collegeId, own.student.id, Date.now());
      return NextResponse.json({ tickets: [], notice: own.eligibility.message });
    }
    const snap = await theatreCol(db, session.collegeId, "theatreTickets").where("studentId", "==", own.student.id).get();
    const now = Date.now();
    const shows = new Map<string, TheatreShow | null>();
    const tickets = [];
    for (const d of snap.docs) {
      const t = { ...(d.data() as TheatreTicket), id: d.id };
      if (!shows.has(t.showId)) {
        const s = await theatreCol(db, session.collegeId, "theatreShows").doc(t.showId).get();
        shows.set(t.showId, s.exists ? ({ ...(s.data() as TheatreShow), id: s.id }) : null);
      }
      const show = shows.get(t.showId);
      if (!show) continue;
      tickets.push({
        id: t.id, code: t.code, seatId: t.seatId, status: t.status, showId: t.showId,
        movieName: show.movieName, posterUrl: show.posterUrl, startsAtMs: show.startsAtMs, endsAtMs: show.endsAtMs, cancelUntilMs: cancelDeadline(show), delayedByMin: show.delayedByMin ?? 0,
        showCancelled: show.status === "CANCELLED",
        canCancel: t.status === "ACTIVE" && show.status !== "CANCELLED" && canCancelTicket(show, now),
        canOrderFood: t.status !== "CANCELLED" && foodWindowOpen(show, now),
        foodOpensAtMs: foodOpensAt(show), foodAvailable: show.foodAvailable !== false,
        studentName: t.studentName, rollNumber: t.rollNumber,
      });
    }
    tickets.sort((a, b) => b.startsAtMs - a.startsAtMs);
    return NextResponse.json({ tickets });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-tickets GET");
  }
}
