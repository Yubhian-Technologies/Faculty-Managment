export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canStudentSeeShow } from "@/lib/theatre/rules";
import { seatMapData, theatreCol } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";
import type { TheatreShow } from "@/types/theatre";

type Ctx = { params: Promise<{ id: string }> };

// The seat map: which seats are taken (no names) and which are mine.
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const { id } = await params;
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const ref = theatreCol(db, session.collegeId, "theatreShows").doc(id);
    const snap = await ref.get();
    const show = snap.exists ? ({ ...(snap.data() as TheatreShow), id }) : null;
    if (!show || show.status === "DRAFT" || !canStudentSeeShow(own.student, show)) {
      return NextResponse.json({ error: "Show not found. It may have been deleted." }, { status: 404 });
    }
    const now = Date.now();
    const data = await seatMapData(db, session.collegeId, id, now);
    const taken: string[] = [];
    const mine: string[] = [];
    for (const d of data.booked) {
      taken.push(d.id);
      if (d.studentId === own.student.id) mine.push(d.id);
    }
    // Picks other students have made but not locked yet ("being booked"), and this student's own picks so a reload keeps them.
    const live = data.holds.filter((h) => h.expiresAtMs > now && !taken.includes(h.id));
    const heldByOthers = live.filter((h) => h.studentId !== own.student.id).map((h) => h.id);
    const myHolds = live.filter((h) => h.studentId === own.student.id).map((h) => h.id);
    return NextResponse.json({
      show: {
        id, movieName: show.movieName, posterUrl: show.posterUrl, startsAtMs: show.startsAtMs, endsAtMs: show.endsAtMs,
        rows: show.rows, seatsPerRow: show.seatsPerRow, rowSeats: show.rowSeats ?? null, blockedSeats: show.blockedSeats ?? [],
        maxSeatsPerStudent: show.maxSeatsPerStudent, status: show.status,
      },
      taken, mine, heldByOthers, myHolds,
    });
  } catch (err) {
    return theatreError(err, "college/student/me/shows/[id] GET");
  }
}
