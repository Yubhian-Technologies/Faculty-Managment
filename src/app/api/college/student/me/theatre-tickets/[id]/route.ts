export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cancelTicket } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError, theatreRateLimited } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const limited = theatreRateLimited("cancel", session.uid);
    if (limited) return limited;
    const { id } = await params;
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    await cancelTicket(db, session.collegeId, id, { studentId: own.student.id }, Date.now());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-tickets/[id] DELETE");
  }
}
