export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validateDecisionInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { notify } from "@/lib/notify";
import { clearEditTrail } from "@/lib/research/changeTracking";
import { applyResearchProfileFields } from "@/lib/research/applyResearchProfileFields";
import type { PublicationStatus, ResearchProfileRequest } from "@/types";

// GET /api/college/research-profile/<id> -> { request }   ONE record, for the R&D record page.
//   The page used to download every research profile of the college to find one. Only the college's R&D head, and only inside
//   their own college - the same rule as the other modules' `[id]` GET. (The document id is the owner's uid.)
export async function GET(_request: Request, { params }: { params: Promise<{ uid: string }> }) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { uid } = await params;
    const snap = await getAdminDb().collection("colleges").doc(session.collegeId).collection("researchProfileRequests").doc(uid).get();
    if (!snap.exists) return NextResponse.json({ error: "Research profile not found. It may have been deleted." }, { status: 404 });
    return NextResponse.json({ request: { id: snap.id, ...snap.data() } });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-profile/[uid] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// R&D's verification decision on a self-submitted PENDING research-profile
// request - the only way these ever change hands (see POST /api/college/
// research-profile for how a staff member submits/resubmits their own).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { uid } = await params;

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody) ?? validateDecisionInput(rawBody as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as { decision?: "APPROVED" | "REJECTED"; rejectionReason?: string };
    if (body.decision !== "APPROVED" && body.decision !== "REJECTED") {
      return NextResponse.json({ error: "decision must be APPROVED or REJECTED" }, { status: 400 });
    }

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("researchProfileRequests").doc(uid);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Request not found. It may have been withdrawn or deleted." }, { status: 404 });
    }
    const req = snap.data() as ResearchProfileRequest;
    if (req.status !== "PENDING") {
      return NextResponse.json({ error: "Only a pending submission can be reviewed" }, { status: 409 });
    }

    const now = new Date();
    let reviewedByName = "R&D";
    try {
      const reviewerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      reviewedByName = (reviewerSnap.data() as { name?: string } | undefined)?.name ?? "R&D";
    } catch { /* best-effort */ }

    const status: PublicationStatus = body.decision;
    const updates: Record<string, unknown> = {
      status,
      reviewedBy: session.uid,
      reviewedByName,
      reviewedAt: now,
      updatedAt: now,
    };
    if (status === "REJECTED") updates.rejectionReason = body.rejectionReason ?? "";
    // Approved: the submitted values are the verified ones now, nothing left to compare.
    if (status === "APPROVED") Object.assign(updates, clearEditTrail());
    await ref.update(updates);

    if (status === "APPROVED") {
      await applyResearchProfileFields(db, session.collegeId, uid, {
        orcidId: req.orcidId,
        scopusAuthorId: req.scopusAuthorId,
        researcherId: req.researcherId,
        googleScholarId: req.googleScholarId,
        irinsProfile: req.irinsProfile,
      });
    }

    await notify(
      db, session.collegeId, uid,
      "RESEARCH_PROFILE_REVIEWED",
      status === "APPROVED" ? "Research profile approved" : "Research profile rejected",
      status === "APPROVED"
        ? "Your researcher IDs were verified and now show on your profile"
        : `Your researcher ID submission was rejected${body.rejectionReason ? `: ${body.rejectionReason}` : ""} - you can correct and resubmit it`
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-profile/[uid] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
