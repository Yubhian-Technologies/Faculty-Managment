export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { issueAppointment, type IssueAppointmentInput } from "@/lib/hiring/offerService";
import { actorOf, hiringErrorResponse, SERVER_ERROR } from "@/lib/hiring/http";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "HOD", "ACCOUNTS", "COLLEGE_ACCOUNTS", "HR");
    const { searchParams } = new URL(request.url);
    const batchId = searchParams.get("batchId");
    const candidateId = searchParams.get("candidateId");

    const db = getAdminDb();
    let query = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("appointmentLetters") as FirebaseFirestore.Query;

    if (batchId) query = query.where("batchId", "==", batchId);
    if (candidateId) query = query.where("candidateId", "==", candidateId);

    const snap = await query.get();
    const letters = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => {
        const ta = (a as { generatedAt?: { toMillis?: () => number } }).generatedAt?.toMillis?.() ?? 0;
        const tb = (b as { generatedAt?: { toMillis?: () => number } }).generatedAt?.toMillis?.() ?? 0;
        return tb - ta;
      });

    return NextResponse.json({ letters });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[appointment-letters GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as Partial<IssueAppointmentInput>;

    const { candidateId, batchId, designation, department, joiningDate } = body;
    if (!candidateId || !batchId || !designation || !department || !joiningDate) {
      return NextResponse.json({ error: "Fill in all required fields." }, { status: 400 });
    }

    // Rules (accepted offer, joining letter on file, written once) live in lib/hiring/offerService.
    const db = getAdminDb();
    const actor = await actorOf(db, session.collegeId, session.uid);
    const { id, ccEmails } = await issueAppointment(db, session.collegeId, actor, body as IssueAppointmentInput);
    return NextResponse.json({ id, ok: true, ccEmails });
  } catch (err) {
    const mapped = hiringErrorResponse(err);
    if (mapped) return mapped;
    console.error("[appointment-letters POST]", err);
    return NextResponse.json(SERVER_ERROR, { status: 500 });
  }
}
