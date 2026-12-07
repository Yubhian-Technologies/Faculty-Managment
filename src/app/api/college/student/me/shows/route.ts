export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { theatreCol } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";
import type { TheatreShow } from "@/types/theatre";

// Open shows for THIS student's gender only. A non-hosteller (or a record with no gender) gets none and the reason.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    if (!own.eligibility.ok) return NextResponse.json({ shows: [], notice: own.eligibility.message });

    const snap = await theatreCol(db, session.collegeId, "theatreShows")
      .where("audience", "==", own.eligibility.audience).where("status", "==", "OPEN").get();
    const now = Date.now();
    const shows = snap.docs
      .map((d) => ({ ...(d.data() as TheatreShow), id: d.id }))
      .filter((s) => s.endsAtMs > now)
      .sort((a, b) => a.startsAtMs - b.startsAtMs)
      .map((s) => ({
        id: s.id, movieName: s.movieName, posterUrl: s.posterUrl, startsAtMs: s.startsAtMs, endsAtMs: s.endsAtMs,
        maxSeatsPerStudent: s.maxSeatsPerStudent, seatsLeft: Math.max(0, s.rows * s.seatsPerRow - (s.blockedSeats?.length ?? 0) - (s.bookedCount ?? 0)),
        started: now >= s.startsAtMs,
      }));
    return NextResponse.json({ shows, notice: null });
  } catch (err) {
    return theatreError(err, "college/student/me/shows GET");
  }
}
