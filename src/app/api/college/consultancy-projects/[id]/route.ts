export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isPlainObject, researchBodyProblem } from "@/lib/research/inputRules";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { notify } from "@/lib/notify";
import { finalizeFacultyConsultants } from "@/lib/research/finalizeConsultants";
import { validateConsultancyBody } from "@/lib/research/validateConsultancyProject";
import { notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { buildEditTrail, summarizeFieldChanges } from "@/lib/research/changeTracking";
import { applyReviewDecision, ReviewConflict, updateIfUnchanged } from "@/lib/research/reviewDecision";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { CONSULTANCY_CATEGORIES, CONSULTANCY_CLIENT_TYPES, CONSULTANCY_DELIVERABLES } from "@/lib/research/consultancyProjectOptions";
import type { ConsultancyCategory, ConsultancyClientType, ConsultancyDeliverable, PublicationStatus } from "@/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("consultancyProjects").doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Consultancy project not found" }, { status: 404 });
    }

    return NextResponse.json({ project: { id: snap.id, ...snap.data() } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/consultancy-projects/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface ConsultancyProjectPatchBody {
  title?: string;
  facultyConsultantIds?: string[];
  department?: string;
  clientName?: string;
  clientType?: ConsultancyClientType;
  consultancyCategory?: ConsultancyCategory;
  problemStatement?: string;
  projectStatus?: "ONGOING" | "COMPLETED";
  startDate?: string;
  endDate?: string;
  durationMonths?: number;
  consultancyAmount?: number;
  amountReceived?: number;
  amountReceivedDate?: string;
  institutionalInfrastructureUsage?: "YES" | "NO";
  hoursSpentDuringAcademicHours?: number;
  institutionalShare?: number;
  facultyShare?: number;
  facultyShareProofUrl?: string;
  deliverables?: ConsultancyDeliverable[];
  completionReportUrl?: string;
  incomeSupportingDocUrl?: string;
  // R&D's verification decision on a self-submitted PENDING record.
  decision?: "APPROVED" | "REJECTED";
  // The record's updatedAt as R&D saw it; a decision on a record changed since then is refused (lib/research/reviewDecision.ts).
  expectedUpdatedAt?: number | string;
  rejectionReason?: string;
}

const EDITABLE_KEYS = [
  "title", "department",
  "clientName", "clientType", "consultancyCategory", "problemStatement",
  "projectStatus", "startDate", "endDate", "durationMonths", "consultancyAmount", "amountReceived",
  "amountReceivedDate", "institutionalInfrastructureUsage", "hoursSpentDuringAcademicHours",
  "institutionalShare", "facultyShare", "facultyShareProofUrl", "deliverables",
  "completionReportUrl", "incomeSupportingDocUrl",
] as const satisfies readonly (keyof ConsultancyProjectPatchBody)[];

function pickEditableFields(body: ConsultancyProjectPatchBody): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const key of EDITABLE_KEYS) {
    if (body[key] === undefined) continue;
    if (key === "clientType" && !CONSULTANCY_CLIENT_TYPES.includes(body.clientType as ConsultancyClientType)) continue;
    if (key === "consultancyCategory" && !CONSULTANCY_CATEGORIES.includes(body.consultancyCategory as ConsultancyCategory)) continue;
    if (key === "projectStatus" && body.projectStatus !== "ONGOING" && body.projectStatus !== "COMPLETED") continue;
    if (key === "deliverables") {
      updates.deliverables = (body.deliverables ?? []).filter((d) => CONSULTANCY_DELIVERABLES.includes(d));
      continue;
    }
    updates[key] = body[key];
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
    const body = rawBody as ConsultancyProjectPatchBody;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("consultancyProjects").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Consultancy project not found" }, { status: 404 });
    }
    const project = snap.data() as { uid: string; title: string; status?: PublicationStatus };
    const isRnD = holdsRole(session, "R_AND_D");
    const isOwner = project.uid === session.uid;
    if (!isRnD && !isOwner) {
      return NextResponse.json({ error: "Not authorized to edit this consultancy project" }, { status: 403 });
    }

    // Consultant names are re-resolved from the submitted Faculty IDs. Only
    // touched when the client sent IDs, so a record that still carries older
    // free-text names isn't blanked by an edit that never mentions consultants.
    let consultantFields: Record<string, unknown> = {};
    if (!body.decision && body.facultyConsultantIds !== undefined) {
      const consultants = await finalizeFacultyConsultants(db, session.collegeId, body.facultyConsultantIds);
      if ("error" in consultants) return NextResponse.json({ error: consultants.error }, { status: 400 });
      consultantFields = consultants.fields;
    }

    // R&D's verification decision - approve/reject a self-submitted record.
    // Input rules (lib/research/inputRules.ts): a value the record already holds is not judged again.
    const inputProblem = researchBodyProblem(rawBody, snap.data());
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });

    if (body.decision) {
      if (!isRnD) {
        return NextResponse.json({ error: "Only R&D can verify a consultancy project" }, { status: 403 });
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

      await writeAuditLogSafe(db, session.collegeId, { action: "RD_CONSULTANCY_PROJECT_UPDATED", performedBy: session.uid, performedByName: reviewedByName, targetId: id, details: { title: project.title, decision: body.decision } });

      await notify(
        db, session.collegeId, project.uid,
        "CONSULTANCY_PROJECT_REVIEWED",
        body.decision === "APPROVED" ? "Consultancy project approved" : "Consultancy project rejected",
        body.decision === "APPROVED"
          ? `"${project.title}" was verified and now shows as an official record`
          : `"${project.title}" was rejected${body.rejectionReason ? `: ${body.rejectionReason}` : ""} - you can edit and resubmit it`
      );

      return NextResponse.json({ ok: true });
    }

    // Owner editing+resubmitting their own rejected submission.
    // An owner editing their OWN record always sends it back for verification -
    // at any status, not just a rejected or sent-back one, and including an
    // owner who is also the R&D head. Editing is a separate act from
    // reviewing: the decision branch above is still the only way to approve,
    // and R&D can still approve their own record there.
    if (isOwner) {
      const wasApproved = project.status === "APPROVED";
      // The owner resubmits the whole form, so the same compulsory-sections rule
      // as a fresh submission applies to what they send.
      const consultantCount = (consultantFields.facultyConsultants as unknown[] | undefined)?.length ?? 0;
      const validationError = validateConsultancyBody(
        { ...body, deliverables: pickEditableFields(body).deliverables as string[] | undefined },
        consultantCount
      );
      if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

      const route = await resolveSubmissionRoute(db, session.collegeId, session.uid, isRnD);
      const now = new Date();
      const updates: Record<string, unknown> = {
        ...routeFields(route),
        sentBackReason: FieldValue.delete(),
        coordinatorNote: FieldValue.delete(),
        ...pickEditableFields(body),
        ...consultantFields,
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
        existing: snap.data() as Record<string, unknown>, incoming: updates, moduleSlug: "consultancy-projects",
        editorUid: session.uid, editorName, now,
      });
      Object.assign(updates, trail.updates);
      await updateIfUnchanged(db, ref, snap, updates);
      await writeAuditLogSafe(db, session.collegeId, { action: "RD_CONSULTANCY_PROJECT_UPDATED", performedBy: session.uid, performedByName: editorName, targetId: id, details: { title: body.title ?? project.title } });
      await notifyReviewer(db, session.collegeId, route, {
        type: "CONSULTANCY_PROJECT_PENDING_VERIFICATION", title: wasApproved ? "Consultancy project edited after approval - re-verification needed" : "Consultancy project resubmitted for verification",
        message: wasApproved
          ? `Consultancy project ("${body.title ?? project.title}") was edited after approval and needs re-verification - changed: ${summarizeFieldChanges(trail.changes)}`
          : `A previously rejected consultancy project ("${body.title ?? project.title}") was corrected and resubmitted`,
        rndLink: "/r-and-d/consultancy-projects",
      });
      return NextResponse.json({ ok: true });
    }

    // R&D's own full edit - any field, any status.
    await updateIfUnchanged(db, ref, snap, { ...pickEditableFields(body), ...consultantFields, updatedAt: new Date() });
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_CONSULTANCY_PROJECT_UPDATED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { title: project.title } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof ReviewConflict) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    console.error("[college/consultancy-projects/[id] PATCH]", err);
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
    const ref = db.collection("colleges").doc(session.collegeId).collection("consultancyProjects").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Consultancy project not found" }, { status: 404 });
    }
    const project = snap.data() as { title?: string; uid?: string };

    await ref.delete();
    let actorName = "Unknown";
    try {
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Unknown";
    } catch { /* best-effort */ }
    await writeAuditLogSafe(db, session.collegeId, { action: "RD_CONSULTANCY_PROJECT_DELETED", performedBy: session.uid, performedByName: actorName, targetId: id, details: { title: project.title, uid: project.uid } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/consultancy-projects/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
