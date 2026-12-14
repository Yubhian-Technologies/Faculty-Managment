export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { theatreCol, withBookedCounts } from "@/lib/theatre/server";
import { totalSeats } from "@/lib/theatre/rules";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";
import type { TheatreShow } from "@/types/theatre";

// Open shows for THIS student's gender only. A non-hosteller (or a record with no gender) gets none and the reason.
// With `?eligibilityOnly=true`, returns just `{ hosteller: boolean }` so the student nav can hide Movie Shows from day scholars.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    if (new URL(request.url).searchParams.get("eligibilityOnly") === "true") {
      return NextResponse.json({ hosteller: own.student.hosteller === true });
    }
    if (!own.eligibility.ok) return NextResponse.json({ shows: [], notice: own.eligibility.message });

    const snap = await theatreCol(db, session.collegeId, "theatreShows")
      .where("audience", "==", own.eligibility.audience).where("status", "in", ["OPEN", "CLOSED"]).get();
    const now = Date.now();
    const live = snap.docs
      .map((d) => ({ ...(d.data() as TheatreShow), id: d.id }))
      // Open shows, plus shows that closed themselves because every seat was taken (listed as sold out).
      .filter((s) => s.endsAtMs > now && (s.status === "OPEN" || s.autoClosed === true))
      .sort((a, b) => a.startsAtMs - b.startsAtMs);
    const shows = (await withBookedCounts(db, session.collegeId, live))
      .map((s) => ({
        id: s.id, movieName: s.movieName, posterUrl: s.posterUrl, startsAtMs: s.startsAtMs, endsAtMs: s.endsAtMs,
        maxSeatsPerStudent: s.maxSeatsPerStudent, seatsLeft: Math.max(0, totalSeats(s) - (s.bookedCount ?? 0)),
        started: now >= s.startsAtMs, delayedByMin: s.delayedByMin ?? 0,
        full: s.status === "CLOSED" || totalSeats(s) - (s.bookedCount ?? 0) <= 0,
      }));
    return NextResponse.json({ shows, notice: null });
  } catch (err) {
    return theatreError(err, "college/student/me/shows GET");
  }
}
