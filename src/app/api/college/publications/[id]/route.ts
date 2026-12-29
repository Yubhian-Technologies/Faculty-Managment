export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isPlainObject, researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validatePublicationInput } from "@/lib/research/validateResearchInput";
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
import { finalizePublicationDetails, deriveFlatFields, summarizeChanges } from "@/lib/publications/deriveFlatFields";
import { checkIsbnForSave } from "@/lib/publications/isbnGuard";
import { duplicateRefusalForSave, duplicateWarningsForSave, invalidateCollegePublications } from "@/lib/publications/duplicateWarningServer";
import { keyFields, keysOfStored, mergedKeySource } from "@/lib/publications/identityKeys";
import type { StoredPublicationData } from "@/lib/publications/storedPublication";
import type { PublicationDetails, PublicationStatus } from "@/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("publications").doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Publication not found" }, { status: 404 });
    }

    return NextResponse.json({ publication: { id: snap.id, ...snap.data() } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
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
    const body = rawBody as Partial<{
      title: string;
      coAuthors: string;
      citation: string;
      journalOrConference: string;
      publicationYear: number;
      indexing: string;
      driveLink: string;
      // Extra report fields - see ResearchPublication (src/types/core.ts).
      department: string;
      authorPosition: string;
      venueType: string;
      facultyOrStudent: string;
      impactFactor: string;
      sjr: string;
      quartile: string;
      isbnIssn: string;
      // R&D's verification decision on a self-submitted PENDING record.
      decision: "APPROVED" | "REJECTED";
      // The record's updatedAt as R&D saw it; a decision on a record changed since then is refused (lib/research/reviewDecision.ts).
      expectedUpdatedAt: number | string;
      rejectionReason: string;
      details: PublicationDetails;
    }>;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("publications").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Publication not found" }, { status: 404 });
    }
    const pub = snap.data() as {
      uid: string; title: string; status?: PublicationStatus;
      internalAuthorUids?: string[]; details?: PublicationDetails;
    };
    const isRnD = holdsRole(session, "R_AND_D");
    const isOwner = pub.uid === session.uid;
    const isCoAuthor = (pub.internalAuthorUids ?? []).includes(session.uid);
    if (!isRnD && !isOwner && !isCoAuthor) {
      return NextResponse.json({ error: "Not authorized to edit this publication" }, { status: 403 });
    }

    // R&D's verification decision - approve/reject a self-submitted record.
    // Input rules (lib/research/inputRules.ts): a value the record already holds is not judged again.
    const inputProblem = researchBodyProblem(rawBody, snap.data()) ?? validatePublicationInput(rawBody as Json, snap.data() as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });

    if (body.decision) {
      if (!isRnD) {
        return NextResponse.json({ error: "Only R&D can verify a publication" }, { status: 403 });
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

      invalidateCollegePublications(session.collegeId);
      await writeAuditLogSafe(db, session.collegeId, { action: "RD_PUBLICATION_UPDATED", performedBy: session.uid, performedByName: reviewedByName, targetId: id, details: { title: pub.title, decision: body.decision } });

      await notify(
        db, session.collegeId, pub.uid,
        "PUBLICATION_REVIEWED",
        body.decision === "APPROVED" ? "Publication approved" : "Publication rejected",
        body.decision === "APPROVED"
          ? `"${pub.title}" was verified and now shows as an official record`
          : `"${pub.title}" was rejected${body.rejectionReason ? `: ${body.rejectionReason}` : ""} - you can edit and resubmit it`
      );

      return NextResponse.json({ ok: true });
    }

    // Owner or a verified Internal co-author editing this record - allowed
    // at any status, not just REJECTED (they can correct a still-PENDING
    // submission before R&D even looks at it). Editing an already-APPROVED
    // record reopens it for re-verification and logs exactly what changed,
    // rather than silently re-approving stale info.
    //
    // This holds for the R&D head editing a record of their OWN too, which is
    // what the button on their profile says it does ("Edit (sends for
    // re-verification)"). They used to fall through to the full-edit branch
    // below, which leaves the status alone - so their changes to an approved
    // record went live without anyone, themselves included, verifying them.
    // Reviewing is a separate act from editing: the decision branch above is
    // still the only way to approve, and they can still approve their own.
    if (isOwner || isCoAuthor) {
      const wasApproved = pub.status === "APPROVED";
      // isRnD here only decides whether the department's R&D Coordinator sees
      // it first, matching how the same person's NEW records are routed.
      const route = await resolveSubmissionRoute(db, session.collegeId, pub.uid, isRnD);
      const now = new Date();
      const updates: Record<string, unknown> = {
        updatedAt: now,
        ...routeFields(route),
        sentBackReason: FieldValue.delete(),
        coordinatorNote: FieldValue.delete(),
        status: route.status satisfies PublicationStatus,
        reviewedBy: FieldValue.delete(),
        reviewedByName: FieldValue.delete(),
        reviewedAt: FieldValue.delete(),
        rejectionReason: FieldValue.delete(),
      };
      let editorName = "A staff member";
      try {
        const editorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
        editorName = (editorSnap.data() as { name?: string } | undefined)?.name ?? editorName;
      } catch { /* best-effort */ }

      let changes: string[] = [];
      let fieldSummary = "";
      if (body.details) {
        const isbnError = checkIsbnForSave(body.details.type, body.details.isbnNumber, { previousIsbn: pub.details?.isbnNumber });
        if (isbnError) return NextResponse.json({ error: isbnError }, { status: 400 });
        // Refused when this edit INTRODUCES a pair already recorded elsewhere in the
        // college; a pair the record already held is never re-judged, so an old
        // duplicate can still have its other fields corrected.
        const duplicate = await duplicateRefusalForSave(db, session.collegeId, pub.uid, body.details, pub.details, { excludeId: id });
        if (duplicate) return NextResponse.json({ error: duplicate }, { status: 409 });
        const { details, internalAuthorUids } = await finalizePublicationDetails(db, session.collegeId, body.details);
        if (wasApproved && pub.details) changes = summarizeChanges(pub.details, details);
        Object.assign(updates, { details, internalAuthorUids }, deriveFlatFields(details));
        // Exactly which detail fields moved since R&D verified it (before -> after), for the reviewer.
        const trail = buildEditTrail({
          existing: { ...(pub.details ?? {}), status: pub.status, verifiedSnapshot: (snap.data() as { verifiedSnapshot?: unknown }).verifiedSnapshot },
          incoming: details as unknown as Record<string, unknown>,
          moduleSlug: "publications", editorUid: session.uid, editorName, now,
        });
        Object.assign(updates, trail.updates);
        if (trail.reopened) changes = trail.changes.map((c) => `${c.label} changed`);
        fieldSummary = summarizeFieldChanges(trail.changes);
      } else {
        if (body.title !== undefined) updates.title = body.title;
        if (body.coAuthors !== undefined) updates.coAuthors = body.coAuthors;
        if (body.journalOrConference !== undefined) updates.journalOrConference = body.journalOrConference;
        if (body.publicationYear !== undefined) updates.publicationYear = body.publicationYear;
        if (body.indexing !== undefined) updates.indexing = body.indexing;
        if (body.driveLink !== undefined) updates.driveLink = body.driveLink;
      }

      if (wasApproved) {
        updates.changeLog = FieldValue.arrayUnion({
          changedAt: now, changedBy: session.uid, changedByName: editorName,
          changes: changes.length > 0 ? changes : ["Details updated"],
        });
      }

      // The keys follow whatever identity the record holds after this edit (removed when the pair became incomplete).
      Object.assign(updates, keyFields(keysOfStored(mergedKeySource(snap.data() as StoredPublicationData, updates)), FieldValue.delete()));
      await updateIfUnchanged(db, ref, snap, updates);
      invalidateCollegePublications(session.collegeId);
      await writeAuditLogSafe(db, session.collegeId, { action: "RD_PUBLICATION_UPDATED", performedBy: session.uid, performedByName: editorName, targetId: id, details: { title: body.title ?? pub.title } });
      await notifyReviewer(db, session.collegeId, route, {
        type: "PUBLICATION_PENDING_VERIFICATION",
        title: wasApproved ? "Approved publication edited - re-verification needed" : "Publication resubmitted for verification",
        message: wasApproved
          ? `${editorName} edited "${body.title ?? pub.title}" after approval - changed: ${fieldSummary || (changes.length > 0 ? changes : ["Details updated"]).join(", ")}`
          : `${editorName} submitted/corrected "${body.title ?? pub.title}" for verification`,
        rndLink: "/r-and-d/publications",
      });
      // Told, not refused. Checked against the RECORD OWNER's profile, not the
      // editor's - a co-author editing it is correcting that person's record.
      // finalizePublicationDetails leaves the three identifiers untouched, so
      // the body's own values are what was saved.
      const warnings = await duplicateWarningsForSave(db, session.collegeId, pub.uid, body.details, { excludeId: id });
      return NextResponse.json({ ok: true, ...(warnings.length ? { warnings } : {}) });
    }

    // R&D editing SOMEONE ELSE's record - any field, any status. An owner's own
    // edit is handled above, whether or not they are also R&D.
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.details) {
      const isbnError = checkIsbnForSave(body.details.type, body.details.isbnNumber, { previousIsbn: pub.details?.isbnNumber });
      if (isbnError) return NextResponse.json({ error: isbnError }, { status: 400 });
      // Refused when this edit INTRODUCES a pair already recorded elsewhere in the
      // college; a pair the record already held is never re-judged, so an old
      // duplicate can still have its other fields corrected.
      const duplicate = await duplicateRefusalForSave(db, session.collegeId, pub.uid, body.details, pub.details, { excludeId: id });
      if (duplicate) return NextResponse.json({ error: duplicate }, { status: 409 });
      const { details, internalAuthorUids } = await finalizePublicationDetails(db, session.collegeId, body.details);
      Object.assign(updates, { details, internalAuthorUids }, deriveFlatFields(details));
    }
    if (body.title !== undefined) updates.title = body.title;
    if (body.coAuthors !== undefined) updates.coAuthors = body.coAuthors;
    if (body.citation !== undefined) updates.citation = body.citation;
    if (body.journalOrConference !== undefined) updates.journalOrConference = body.journalOrConference;
    if (body.publicationYear !== undefined) updates.publicationYear = body.publicationYear;
    if (body.indexing !== undefined) updates.indexing = body.indexing;
    if (body.department !== undefined) updates.department = body.department;
    if (body.authorPosition !== undefined) updates.authorPosition = body.authorPosition;
    if (body.venueType !== undefined) updates.venueType = body.venueType;
    if (body.facultyOrStudent !== undefined) updates.facultyOrStudent = body.facultyOrStudent;
    if (body.impactFactor !== undefined) updates.impactFactor = body.impactFactor;
    if (body.sjr !== undefined) updates.sjr = body.sjr;
    if (body.quartile !== undefined) updates.quartile = body.quartile;
    if (body.isbnIssn !== undefined) updates.isbnIssn = body.isbnIssn;
    if (body.driveLink !== undefined) updates.driveLink = body.driveLink;

    Object.assign(updates, keyFields(keysOfStored(mergedKeySource(snap.data() as StoredPublicationData, updates)), FieldValue.delete()));
    await updateIfUnchanged(db, ref, snap, updates);
    invalidateCollegePublications(session.collegeId);
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PUBLICATION_UPDATED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { title: body.title ?? pub.title } });
    const warnings = await duplicateWarningsForSave(db, session.collegeId, pub.uid, body.details, { excludeId: id });
    return NextResponse.json({ ok: true, ...(warnings.length ? { warnings } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof ReviewConflict) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    console.error("[college/publications/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("publications").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Publication not found. It may have been deleted." }, { status: 404 });
    }
    const pub = snap.data() as { title?: string; uid?: string; status?: PublicationStatus };

    // R&D may delete any record; anyone else only the one they submitted themselves (for
    // example one of two copies the repeat warning pointed out). A verified co-author's
    // profile also lists the record, but it belongs to whoever submitted it.
    const isRnD = holdsRole(session, "R_AND_D");
    const isSubmitter = !!pub.uid && pub.uid === session.uid;
    if (!isRnD && !isSubmitter) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }

    await ref.delete();
    invalidateCollegePublications(session.collegeId);
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PUBLICATION_DELETED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { title: pub.title, uid: pub.uid, status: pub.status ?? "APPROVED", ...(isSubmitter && !isRnD ? { self: true } : {}) } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
