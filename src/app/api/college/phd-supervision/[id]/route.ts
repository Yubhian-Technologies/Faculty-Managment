export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isPlainObject, researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validatePhdInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { notify } from "@/lib/notify";
import { notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { buildEditTrail, summarizeFieldChanges } from "@/lib/research/changeTracking";
import { applyReviewDecision, ReviewConflict, updateIfUnchanged } from "@/lib/research/reviewDecision";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import type {
  PhdAwardNature, PhdAwardType, PhdFellowshipType, PhdGuideStatus, PhdRecognizedSupervisor,
  PublicationStatus, SeedFundingPaperItem, SeedFundingPatentItem,
} from "@/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("phdSupervisions").doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Ph.D. supervision record not found" }, { status: 404 });
    }

    return NextResponse.json({ record: { id: snap.id, ...snap.data() } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/phd-supervision/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface PhdSupervisionPatchBody {
  recognizedSupervisor?: PhdRecognizedSupervisor;
  otherUniversityName?: string;
  guideStatus?: PhdGuideStatus;
  scholarName?: string;
  scholarDepartment?: string;
  scholarAffiliation?: string;
  scholarPhone?: string;
  yearOfAllocation?: string;
  allotmentOrderUrl?: string;
  yearsCompleted?: number;
  degreeAwarded?: "YES" | "NO";
  dateOfAward?: string;
  awardedDegreeProofUrl?: string;
  papersPublished?: SeedFundingPaperItem[];
  patents?: SeedFundingPatentItem[];
  fellowshipReceived?: "YES" | "NO";
  fellowshipType?: PhdFellowshipType;
  fellowshipName?: string;
  fellowshipAmount?: number;
  awardsReceived?: "YES" | "NO";
  awardName?: string;
  awardType?: PhdAwardType;
  awardNature?: PhdAwardNature;
  awardDetails?: string;
  decision?: "APPROVED" | "REJECTED";
  // The record's updatedAt as R&D saw it; a decision on a record changed since then is refused (lib/research/reviewDecision.ts).
  expectedUpdatedAt?: number | string;
  rejectionReason?: string;
}

const EDITABLE_KEYS = [
  "recognizedSupervisor", "otherUniversityName", "guideStatus", "scholarName", "scholarDepartment",
  "scholarAffiliation", "scholarPhone", "yearOfAllocation", "allotmentOrderUrl", "yearsCompleted",
  "degreeAwarded", "dateOfAward", "awardedDegreeProofUrl", "papersPublished", "patents",
  "fellowshipReceived", "fellowshipType", "fellowshipName", "fellowshipAmount", "awardsReceived",
  "awardName", "awardType", "awardNature", "awardDetails",
] as const satisfies readonly (keyof PhdSupervisionPatchBody)[];

function pickEditableFields(body: PhdSupervisionPatchBody): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const key of EDITABLE_KEYS) {
    if (body[key] !== undefined) updates[key] = body[key];
  }
  return updates;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    const { id } = await params;

    const rawBody = await readJsonBody(request);
    if (!isPlainObject(rawBody)) return NextResponse.json({ error: "The request must be a JSON object." }, { status: 400 });
    const body = rawBody as PhdSupervisionPatchBody;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("phdSupervisions").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Ph.D. supervision record not found" }, { status: 404 });
    }
    const record = snap.data() as { uid: string; scholarName: string; status?: PublicationStatus };
    const isRnD = holdsRole(session, "R_AND_D");
    const isOwner = record.uid === session.uid;
    if (!isRnD && !isOwner) {
      return NextResponse.json({ error: "You do not have access to edit this record." }, { status: 403 });
    }

    // Input rules (lib/research/inputRules.ts): a value the record already holds is not judged again.
    const inputProblem = researchBodyProblem(rawBody, snap.data()) ?? validatePhdInput(rawBody as Json, snap.data() as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });

    if (body.decision) {
      if (!isRnD) {
        return NextResponse.json({ error: "Only R&D can verify a Ph.D. supervision record" }, { status: 403 });
      }
      const now = new Date();
      let reviewedByName = "R&D";
      try {
        const reviewerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
        reviewedByName = (reviewerSnap.data() as { name?: string } | undefined)?.name ?? "R&D";
      } catch { /* best-effort */ }

      // Atomic (lib/research/reviewDecision.ts): the record must still be PENDING and exactly the version R&D was shown, else 409 and
      // nothing below (notification, audit) is sent - so a double click or a racing edit can never decide twice or approve unseen content.
      await applyReviewDecision(db, ref, {
        decision: body.decision, rejectionReason: body.rejectionReason, expectedVersion: body.expectedUpdatedAt,
        reviewerUid: session.uid, reviewerName: reviewedByName, now,
      });

      await writeAuditLogSafe(db, session.collegeId, { action: "RD_PHD_SUPERVISION_UPDATED", performedBy: session.uid, performedByName: reviewedByName, targetId: id, details: { scholarName: record.scholarName, decision: body.decision } });

      await notify(
        db, session.collegeId, record.uid,
        "PHD_SUPERVISION_REVIEWED",
        body.decision === "APPROVED" ? "Ph.D. supervision record approved" : "Ph.D. supervision record rejected",
        body.decision === "APPROVED"
          ? `Your supervision record for "${record.scholarName}" was verified and now shows as an official record`
          : `Your supervision record for "${record.scholarName}" was rejected${body.rejectionReason ? `: ${body.rejectionReason}` : ""} - you can edit and resubmit it`
      );

      return NextResponse.json({ ok: true });
    }

    // An owner editing their OWN record always sends it back for verification -
    // at any status, not just a rejected or sent-back one, and including an
    // owner who is also the R&D head. Editing is a separate act from
    // reviewing: the decision branch above is still the only way to approve,
    // and R&D can still approve their own record there.
    if (isOwner) {
      const wasApproved = record.status === "APPROVED";
      const route = await resolveSubmissionRoute(db, session.collegeId, session.uid, isRnD);
      const now = new Date();
      const updates: Record<string, unknown> = {
        ...routeFields(route),
        sentBackReason: FieldValue.delete(),
        coordinatorNote: FieldValue.delete(),
        ...pickEditableFields(body),
        updatedAt: now,
        status: route.status satisfies PublicationStatus,
        reviewedBy: FieldValue.delete(),
        reviewedByName: FieldValue.delete(),
        reviewedAt: FieldValue.delete(),
        rejectionReason: FieldValue.delete(),
      };

      let editorName = "Unknown";
      try {
        const editorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
        editorName = (editorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
      } catch { /* best-effort */ }
      // After an approved record is edited, say exactly which fields moved (vs the verified version).
      const trail = buildEditTrail({
        existing: snap.data() as Record<string, unknown>, incoming: updates, moduleSlug: "phd-supervision",
        editorUid: session.uid, editorName, now,
      });
      Object.assign(updates, trail.updates);
      await updateIfUnchanged(db, ref, snap, updates);
      await writeAuditLogSafe(db, session.collegeId, { action: "RD_PHD_SUPERVISION_UPDATED", performedBy: session.uid, performedByName: editorName, targetId: id, details: { scholarName: body.scholarName ?? record.scholarName } });
      await notifyReviewer(db, session.collegeId, route, {
        type: "PHD_SUPERVISION_PENDING_VERIFICATION", title: wasApproved ? "Ph.D. supervision record edited after approval - re-verification needed" : "Ph.D. supervision record resubmitted for verification",
        message: wasApproved
          ? `Ph.D. supervision record ("${body.scholarName ?? record.scholarName}") was edited after approval and needs re-verification - changed: ${summarizeFieldChanges(trail.changes)}`
          : `A previously rejected supervision record ("${body.scholarName ?? record.scholarName}") was corrected and resubmitted`,
        rndLink: "/r-and-d/phd-supervision",
      });
      return NextResponse.json({ ok: true });
    }

    await updateIfUnchanged(db, ref, snap, { ...pickEditableFields(body), updatedAt: new Date() });
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PHD_SUPERVISION_UPDATED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { scholarName: record.scholarName } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof ReviewConflict) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    console.error("[college/phd-supervision/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("phdSupervisions").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Ph.D. supervision record not found" }, { status: 404 });
    }
    const record = snap.data() as { scholarName?: string; uid?: string };

    await ref.delete();
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PHD_SUPERVISION_DELETED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { scholarName: record.scholarName, uid: record.uid } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/phd-supervision/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
