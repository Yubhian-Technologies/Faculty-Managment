export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { buildEditTrail, summarizeFieldChanges } from "@/lib/research/changeTracking";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import type { PublicationStatus, UserRole } from "@/types";

// Same eligible-roles list as publications/research-profile - a citation
// metrics record only makes sense for staff who can also have publications
// recorded against them.
const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("citationMetricsRequests");

    // R&D sees every submission on its review page, which asks for it; the
    // same endpoint answers the caller's own My Work module page, and there
    // they get only their own (see wantsWholeCollege). (one doc per uid, keyed by uid).
    const wholeCollege = wantsWholeCollege(request, holdsRole(session, "R_AND_D"));
    const query = wholeCollege ? coll : coll.where("uid", "==", session.uid);
    const snap = await query.get();
    // A record still with the department's coordinator, or sent back to its
    // owner, is not R&D's to see yet - only the owner's own read shows it.
    const requests = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => !wholeCollege || isVisibleToRnD((r as { status?: string }).status));

    return NextResponse.json({ requests });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/citation-metrics GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);

    const body = (await readJsonBody(request)) as {
      totalCitations?: number | string;
      hIndex?: number | string;
      citationsExcludingSelf?: number | string;
      hIndexExcludingSelf?: number | string;
    };

    const invalid = (v: number | string | undefined) => v === undefined || v === "" || Number.isNaN(Number(v));
    if (
      invalid(body.totalCitations) ||
      invalid(body.hIndex) ||
      invalid(body.citationsExcludingSelf) ||
      invalid(body.hIndexExcludingSelf)
    ) {
      return NextResponse.json({ error: "All citation metrics fields are required and must be valid numbers" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("citationMetricsRequests").doc(session.uid);
    const existing = await ref.get();
    // A still-pending submission can be edited in place: the owner may fix a
    // value before anyone has verified it, and it stays in R&D's queue.
    const ownerSnap = await collegeRef.collection("users").doc(session.uid).get();
    const owner = ownerSnap.data() as { name?: string } | undefined;
    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, session.uid, session.role as UserRole);

    const num = (v: number | string | undefined) => (v === undefined || v === "" ? undefined : Number(v));
    const fields = {
      totalCitations: num(body.totalCitations) ?? 0,
      hIndex: num(body.hIndex) ?? 0,
      citationsExcludingSelf: num(body.citationsExcludingSelf) ?? 0,
      hIndexExcludingSelf: num(body.hIndexExcludingSelf) ?? 0,
    };

    const now = new Date();
    // Two-step verification: the submitter's own department R&D Coordinator
    // checks it first, then R&D. Every submission is verified, R&D's own
    // included - they approve it for themselves from the review page. See
    // resolveSubmissionRoute for the cases that skip the coordinator step.
    const route = await resolveSubmissionRoute(db, session.collegeId, session.uid, holdsRole(session, "R_AND_D"));
    const status: PublicationStatus = route.status;

    // An already-verified record that is edited carries exactly what changed
    // (field, verified value, new value) so the reviewer sees it again.
    const trail = buildEditTrail({
      existing: (existing.data() ?? {}) as Record<string, unknown>,
      incoming: fields,
      moduleSlug: "citation-metrics",
      editorUid: session.uid, editorName: owner?.name ?? "Unknown", now,
    });

    await ref.set({
      collegeId: session.collegeId,
      uid: session.uid,
      ownerName: owner?.name ?? "Unknown",
      ownerRole: session.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      ...fields,
      status,
      ...routeFields(route),
      ...trail.updates,
      createdAt: existing.exists ? (existing.data() as { createdAt?: unknown }).createdAt ?? now : now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: existing.exists ? "RD_CITATION_METRICS_UPDATED" : "RD_CITATION_METRICS_CREATED", performedBy: session.uid, performedByName: owner?.name ?? "Unknown", targetId: session.uid, details: { uid: session.uid, totalCitations: fields.totalCitations, hIndex: fields.hIndex } });

    // The values reach the faculty profile only once R&D approves (the
    // approval route calls applyCitationMetricsFields) - never on submission,
    // and never on the coordinator's forward either: both steps must pass.
    // Whoever reviews next is told - the coordinator, or R&D when there is none.
    await notifyReviewer(db, session.collegeId, route, {
      type: "CITATION_METRICS_PENDING_VERIFICATION",
      title: trail.reopened ? "Citation metrics edited after verification - re-verification needed" : "Citation metrics submitted for verification",
      message: trail.reopened
        ? `${owner?.name ?? "A staff member"} edited their verified citation metrics - changed: ${summarizeFieldChanges(trail.changes)}`
        : `${owner?.name ?? "A staff member"} submitted their citation metrics for verification`,
      rndLink: "/r-and-d/citation-metrics",
    });

    return NextResponse.json({ ok: true, status });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/citation-metrics POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
