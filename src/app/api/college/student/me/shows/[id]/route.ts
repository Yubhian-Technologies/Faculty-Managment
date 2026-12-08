export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canStudentSeeShow } from "@/lib/theatre/rules";
import { theatreCol } from "@/lib/theatre/server";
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
    const seats = await ref.collection("seats").where("ticketId", "!=", null).get();
    const taken: string[] = [];
    const mine: string[] = [];
    for (const d of seats.docs) {
      taken.push(d.id);
      if ((d.data() as { studentId?: string }).studentId === own.student.id) mine.push(d.id);
    }
    return NextResponse.json({
      show: {
        id, movieName: show.movieName, posterUrl: show.posterUrl, startsAtMs: show.startsAtMs, endsAtMs: show.endsAtMs,
        rows: show.rows, seatsPerRow: show.seatsPerRow, rowSeats: show.rowSeats ?? null, blockedSeats: show.blockedSeats ?? [],
        maxSeatsPerStudent: show.maxSeatsPerStudent, status: show.status,
      },
      taken, mine,
    });
  } catch (err) {
    return theatreError(err, "college/student/me/shows/[id] GET");
  }
}
