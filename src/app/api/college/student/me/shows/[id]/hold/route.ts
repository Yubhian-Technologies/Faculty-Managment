export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { setSeatHolds } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError, theatreRateLimited } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };

// { seatIds: ["A1", ...] } - the seats this student has picked but not locked yet. Replaces their earlier picks; [] releases them.
// Other students see these seats as "being booked" until the picks are locked, released, or stop being refreshed.
export async function POST(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const limited = theatreRateLimited("hold", session.uid);
    if (limited) return limited;
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as { seatIds?: unknown };
    if (!Array.isArray(body.seatIds) || body.seatIds.length > 50) return NextResponse.json({ error: "Select the seats again." }, { status: 400 });
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const result = await setSeatHolds(db, session.collegeId, id, own.student, body.seatIds.map(String), Date.now());
    return NextResponse.json(result);
  } catch (err) {
    return theatreError(err, "college/student/me/shows/[id]/hold POST");
  }
}
