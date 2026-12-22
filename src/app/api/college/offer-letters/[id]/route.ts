export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveOfferLetterCcEmails } from "@/lib/firestore/offerLetterCc";
import { changeOfferStatus } from "@/lib/hiring/offerService";
import { actorOf, hiringErrorResponse, SERVER_ERROR } from "@/lib/hiring/http";

// Recomputes the CC list live rather than trusting the value stored at send
// time - covers letters sent before ccEmails was persisted at all, and stays
// correct if the panel/HOD/Principal roster changed since.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "WEBMASTER", "HR", "THEATRE_ADMIN");
    const { id } = await params;
    const db = getAdminDb();

    const letterSnap = await db.collection("colleges").doc(session.collegeId).collection("offerLetters").doc(id).get();
    if (!letterSnap.exists) {
      return NextResponse.json({ error: "Offer letter not found. It may have been deleted." }, { status: 404 });
    }
    const batchId = (letterSnap.data() as { batchId?: string }).batchId ?? "";
    const { ccEmails } = await resolveOfferLetterCcEmails(db, session.collegeId, batchId);

    return NextResponse.json({ ccEmails });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[offer-letters/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HR");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      status?: "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED";
      confirmedDateOfJoining?: string;
    };

    // ACCEPTED / REJECTED share one transactional decision with the candidate's own public form (a staff override
    // for phone / paper confirmations); DRAFT / SENT can no longer reopen a decided offer. See lib/hiring/offerService.
    const db = getAdminDb();
    const actor = await actorOf(db, session.collegeId, session.uid);
    await changeOfferStatus(db, session.collegeId, actor, id, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const mapped = hiringErrorResponse(err);
    if (mapped) return mapped;
    console.error("[offer-letters/[id] PATCH]", err);
    return NextResponse.json(SERVER_ERROR, { status: 500 });
  }
}
