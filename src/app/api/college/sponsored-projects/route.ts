export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem } from "@/lib/research/inputRules";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { fetchOwnAndCoListed } from "@/lib/research/ownAndCoListed";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import { validateSponsoredProjectBody } from "@/lib/research/validateSponsoredProject";
import { finalizeSponsoredCoPis } from "@/lib/research/finalizeSponsoredCoPis";
import type {
  PublicationStatus, SponsoredProjectCoPI, SponsoredProjectSanctionedStatus, SponsoredProjectStatus,
  SponsoredProjectType, SponsoredProjectYearData, UserRole,
} from "@/types";

const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("sponsoredProjects");

    // Three different reads share this endpoint: R&D's review queue (the page
    // asks with ?scope=all), R&D looking at one person's module page (?uid=),
    // and anyone - R&D included - looking at their OWN My Work module page,
    // which is the default and must never widen. See wantsWholeCollege.
    const isRnD = holdsRole(session, "R_AND_D");
    const uidFilter = isRnD ? searchParams.get("uid") : null;
    const wholeCollege = !uidFilter && wantsWholeCollege(request, isRnD);
    const viewingOthers = wholeCollege || !!uidFilter;
    // Own rows also include the ones that name this person (Co-PI / inventor) - see fetchOwnAndCoListed.
    const rows = wholeCollege
      ? (await coll.get()).docs.map((d) => ({ id: d.id, ...d.data() }))
      : await fetchOwnAndCoListed(coll, uidFilter ?? session.uid);
    const projects = rows
      .filter((r) => !viewingOthers || isVisibleToRnD((r as { status?: string }).status))
      .sort((a, b) => {
        const aTime = (a as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        const bTime = (b as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        return bTime - aTime;
      });

    return NextResponse.json({ projects });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/sponsored-projects GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface SponsoredProjectBody {
  uid?: string;
  agencyName?: string;
  schemeName?: string;
  applicationNumber?: string;
  title?: string;
  projectType?: SponsoredProjectType;
  durationMonths?: number;
  objectives?: string;
  tentativeOutcomes?: string;
  piName?: string;
  piDepartment?: string;
  piAffiliation?: string;
  coPiCount?: number;
  coPis?: SponsoredProjectCoPI[];
  projectStatus?: SponsoredProjectStatus;
  dateProposalSubmitted?: string;
  amountApplied?: number;
  extendedToSeedFund?: "YES" | "NO";
  seedFundTitle?: string;
  seedFundAmountSanctioned?: number;
  seedFundSanctionDate?: string;
  sanctionedStatus?: SponsoredProjectSanctionedStatus;
  dateProjectSanctioned?: string;
  dateOfStart?: string;
  financialYearOfStart?: string;
  totalAmountSanctioned?: number;
  recurringAmountSanctioned?: number;
  nonRecurringAmountSanctioned?: number;
  instituteContributionSanctioned?: number;
  dateOfCompletion?: string;
  financialYearOfCompletion?: string;
  noOfYears?: number;
  yearlyData?: SponsoredProjectYearData[];
  progressReportUrl?: string;
  completionReportUrl?: string;
  utilizationCertificateUrl?: string;
  statementOfExpenditureUrl?: string;
  submittedRequiredDocs?: "YES" | "NO";
  dateOfSubmission?: string;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as SponsoredProjectBody;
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
    const { agencyName, schemeName, applicationNumber, title, projectType, objectives, piName, projectStatus } = body;

    if (!uid || !agencyName || !schemeName || !applicationNumber || !title || !projectType || !objectives || !piName || !projectStatus) {
      return NextResponse.json(
        { error: "uid, agencyName, schemeName, applicationNumber, title, projectType, objectives, piName and projectStatus are required" },
        { status: 400 }
      );
    }

    const validationError = validateSponsoredProjectBody(body);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const db = getAdminDb();
    // Co-PIs from this college are resolved against the faculty records; the rest are kept as typed.
    let coPis = body.coPis ?? [];
    let internalAuthorUids: string[] = [];
    if (coPis.length > 0) {
      const finalized = await finalizeSponsoredCoPis(db, session.collegeId, coPis);
      if ("error" in finalized) return NextResponse.json({ error: finalized.error }, { status: 400 });
      coPis = finalized.coPis;
      internalAuthorUids = finalized.internalAuthorUids;
    }
    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Sponsored projects can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("sponsoredProjects").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      agencyName,
      schemeName,
      applicationNumber,
      title,
      projectType,
      durationMonths: body.durationMonths ?? null,
      objectives,
      tentativeOutcomes: body.tentativeOutcomes ?? "",
      piName,
      piDepartment: body.piDepartment ?? "",
      piAffiliation: body.piAffiliation ?? "",
      coPiCount: body.coPiCount ?? null,
      coPis,
      internalAuthorUids,
      projectStatus,
      dateProposalSubmitted: body.dateProposalSubmitted ?? "",
      amountApplied: body.amountApplied ?? null,
      extendedToSeedFund: body.extendedToSeedFund ?? null,
      seedFundTitle: body.extendedToSeedFund === "YES" ? body.seedFundTitle?.trim() ?? "" : "",
      seedFundAmountSanctioned: body.extendedToSeedFund === "YES" ? body.seedFundAmountSanctioned ?? null : null,
      seedFundSanctionDate: body.extendedToSeedFund === "YES" ? body.seedFundSanctionDate ?? "" : "",
      sanctionedStatus: body.sanctionedStatus ?? null,
      dateProjectSanctioned: body.dateProjectSanctioned ?? "",
      dateOfStart: body.dateOfStart ?? "",
      financialYearOfStart: body.financialYearOfStart ?? "",
      totalAmountSanctioned: body.totalAmountSanctioned ?? null,
      recurringAmountSanctioned: body.recurringAmountSanctioned ?? null,
      nonRecurringAmountSanctioned: body.nonRecurringAmountSanctioned ?? null,
      instituteContributionSanctioned: body.instituteContributionSanctioned ?? null,
      dateOfCompletion: body.dateOfCompletion ?? "",
      financialYearOfCompletion: body.financialYearOfCompletion ?? "",
      noOfYears: body.noOfYears ?? null,
      yearlyData: body.yearlyData ?? [],
      progressReportUrl: body.progressReportUrl ?? "",
      completionReportUrl: body.completionReportUrl ?? "",
      utilizationCertificateUrl: body.utilizationCertificateUrl ?? "",
      statementOfExpenditureUrl: body.statementOfExpenditureUrl ?? "",
      submittedRequiredDocs: body.submittedRequiredDocs ?? null,
      dateOfSubmission: body.dateOfSubmission ?? "",
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_SPONSORED_PROJECT_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { title, agencyName, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "SPONSORED_PROJECT_PENDING_VERIFICATION", title: "New sponsored research project submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted "${title}" for verification`,
        rndLink: "/r-and-d/sponsored-projects",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/sponsored-projects POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
