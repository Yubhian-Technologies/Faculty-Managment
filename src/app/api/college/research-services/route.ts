export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validateResearchServiceInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import type {
  ConferenceWorkshopNature, ConferenceWorkshopType, ConvenerCoordinatorItem, EditorPublicationType,
  EditorialRole, OrganizingCommitteeMemberItem, PublicationScope, PublicationStatus, ResearchServiceFundNature,
  ResearchServiceType, ResourcePersonItem, ReviewerType, UserRole,
} from "@/types";

const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("researchServices");

    // Three different reads share this endpoint: R&D's review queue (the page
    // asks with ?scope=all), R&D looking at one person's module page (?uid=),
    // and anyone - R&D included - looking at their OWN My Work module page,
    // which is the default and must never widen. See wantsWholeCollege.
    const isRnD = holdsRole(session, "R_AND_D");
    const uidFilter = isRnD ? searchParams.get("uid") : null;
    const wholeCollege = !uidFilter && wantsWholeCollege(request, isRnD);
    const viewingOthers = wholeCollege || !!uidFilter;
    let query: FirebaseFirestore.Query = coll;
    if (uidFilter) query = query.where("uid", "==", uidFilter);
    else if (!wholeCollege) query = query.where("uid", "==", session.uid);

    const snap = await query.get();
    const records = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => !viewingOthers || isVisibleToRnD((r as { status?: string }).status))
      .sort((a, b) => {
        const aTime = (a as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        const bTime = (b as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        return bTime - aTime;
      });

    return NextResponse.json({ records });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-services GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface ResearchServiceBody {
  uid?: string;
  serviceType?: ResearchServiceType;
  organized?: "YES" | "NO";
  eventType?: ConferenceWorkshopType;
  eventNature?: ConferenceWorkshopNature;
  fundNature?: ResearchServiceFundNature;
  title?: string;
  convenersCount?: number;
  conveners?: ConvenerCoordinatorItem[];
  committeeMembersCount?: number;
  committeeMembers?: OrganizingCommitteeMemberItem[];
  noOfDays?: number;
  academicYear?: string;
  startDate?: string;
  endDate?: string;
  amountSanctioned?: number;
  amountReceived?: number;
  expenditureMade?: number;
  sanctionedLetterUrl?: string;
  brochureUrl?: string;
  scheduleUrl?: string;
  resourcePersonsCount?: number;
  resourcePersons?: ResourcePersonItem[];
  completionReportUrl?: string;
  papersReceived?: number;
  papersAccepted?: number;
  papersPublishedCount?: number;
  papersIndexedCount?: number;
  conferenceProceedingsUrl?: string;
  conferenceProceedingsLink?: string;
  participantsRegisteredInternal?: number;
  participantsRegisteredExternal?: number;
  papersAttendedInternal?: number;
  papersAttendedExternal?: number;
  reviewerType?: ReviewerType;
  reviewerPublicationName?: string;
  reviewerPublisherName?: string;
  reviewerPaperTitle?: string;
  reviewerReviewDate?: string;
  reviewerCertificateUrl?: string;
  editorialRole?: EditorialRole;
  editorPublicationType?: EditorPublicationType;
  editorPublicationName?: string;
  editorPublisher?: string;
  editorPublisherOther?: string;
  editorIssnIsbn?: string;
  editorScope?: PublicationScope;
  editorIndexedIn?: string;
  editorResponsibilities?: string;
  editorPapersChaptersHandled?: number;
  editorAppointmentLetterUrl?: string;
  editorPublicationUrl?: string;
  editorRemarks?: string;
}

const SCALAR_KEYS = [
  "organized", "eventType", "eventNature", "fundNature", "title", "convenersCount",
  "committeeMembersCount", "noOfDays", "academicYear", "startDate", "endDate",
  "amountSanctioned", "amountReceived", "expenditureMade", "sanctionedLetterUrl", "brochureUrl", "scheduleUrl",
  "resourcePersonsCount", "completionReportUrl", "papersReceived", "papersAccepted",
  "papersPublishedCount", "papersIndexedCount", "conferenceProceedingsUrl", "conferenceProceedingsLink", "participantsRegisteredInternal",
  "participantsRegisteredExternal", "papersAttendedInternal", "papersAttendedExternal", "reviewerType",
  "reviewerPublicationName", "reviewerPublisherName", "reviewerPaperTitle", "reviewerReviewDate",
  "reviewerCertificateUrl", "editorialRole", "editorPublicationType", "editorPublicationName", "editorPublisher",
  "editorPublisherOther", "editorIssnIsbn", "editorScope", "editorIndexedIn", "editorResponsibilities",
  "editorPapersChaptersHandled", "editorAppointmentLetterUrl", "editorPublicationUrl", "editorRemarks",
] as const satisfies readonly (keyof ResearchServiceBody)[];

function buildFieldUpdates(body: ResearchServiceBody): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const key of SCALAR_KEYS) {
    updates[key] = body[key] ?? null;
  }
  updates.conveners = body.conveners ?? [];
  updates.committeeMembers = body.committeeMembers ?? [];
  updates.resourcePersons = body.resourcePersons ?? [];
  return updates;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody) ?? validateResearchServiceInput(rawBody as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as ResearchServiceBody;
    // Whose record this is. A `uid` in the body is honoured only for R&D,
    // who can record one on someone else's behalf; everyone else's submission
    // can only ever credit themselves.
    //
    // R&D falls back to their OWN uid when the body names nobody. Their My Work
    // module page posts the fields with no uid by design ("the server infers
    // the submitter from their own session"), which is right for every other
    // role - but left an R&D member recording their own record with
    // `uid === undefined`, turned away as "uid, ... are required". Their own
    // Add page still names the staff member explicitly, so recording on
    // someone else's behalf is unaffected. Same fix as api/college/publications.
    const uid = (isRnD ? body.uid : undefined) ?? session.uid;
    const { serviceType } = body;

    if (!uid || !serviceType) {
      return NextResponse.json({ error: "uid and serviceType are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Research service records can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("researchServices").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      serviceType,
      ...buildFieldUpdates(body),
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_RESEARCH_SERVICE_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { serviceType, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "RESEARCH_SERVICE_PENDING_VERIFICATION", title: "New research service record submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted a ${serviceType.toLowerCase()} record for verification`,
        rndLink: "/r-and-d/research-services",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-services POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
