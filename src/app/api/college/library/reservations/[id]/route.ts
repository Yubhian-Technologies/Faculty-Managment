export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireLibraryDesk } from "@/lib/library/desk";
import { getAdminDb } from "@/lib/firebase/admin";

/** Take a student out of the queue. Borrowing the book closes a reservation by itself (loans POST). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireLibraryDesk("reservations");
    const { id } = await params;
    const ref = getAdminDb().collection("colleges").doc(session.collegeId).collection("bookReservations").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Reservation not found. It may have been deleted." }, { status: 404 });
    const status = snap.get("status");
    if (status !== "WAITING" && status !== "NOTIFIED") {
      return NextResponse.json({ error: "This reservation is already closed." }, { status: 409 });
    }
    await ref.update({ status: "CANCELLED", updatedAt: new Date() });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/library/reservations DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
