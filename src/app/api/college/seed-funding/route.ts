export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validateSeedFundingInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import type {
  PublicationStatus, SeedFundingEquipmentItem, SeedFundingPaperItem,
  SeedFundingPatentItem, SeedFundingProjectStatus, SeedFundingStudentItem, UserRole,
} from "@/types";

const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("seedFundingProjects");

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
    const projects = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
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
    console.error("[college/seed-funding GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface SeedFundingBody {
  uid?: string;
  title?: string;
  durationMonths?: number;
  objectives?: string;
  tentativeOutcomes?: string;
  piName?: string;
  piDepartment?: string;
  studentsInvolvedCount?: number;
  students?: SeedFundingStudentItem[];
  projectStatus?: SeedFundingProjectStatus;
  dateSanctioned?: string;
  dateOfStart?: string;
  financialYearOfStart?: string;
  totalAmountSanctioned?: number;
  recurringAmount?: number;
  nonRecurringAmount?: number;
  equipmentProcured?: SeedFundingEquipmentItem[];
  papersPublished?: SeedFundingPaperItem[];
  patents?: SeedFundingPatentItem[];
  studentsProjectsUG?: number;
  studentsProjectsPG?: number;
  studentsProjectsPhD?: number;
  studentsTrainedCount?: number;
  externalFundedProposalsApplied?: number;
  progressReportUrl?: string;
  utilizationCertificateUrl?: string;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody) ?? validateSeedFundingInput(rawBody as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as SeedFundingBody;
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
    const { title, objectives, piName } = body;
    const projectStatus = body.projectStatus === "SANCTIONED" || body.projectStatus === "COMPLETED" ? body.projectStatus : undefined;

    if (!uid || !title || !objectives || !piName || !projectStatus) {
      return NextResponse.json(
        { error: "uid, title, objectives, piName and projectStatus are required" },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Seed funding projects can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("seedFundingProjects").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      title,
      durationMonths: body.durationMonths ?? null,
      objectives,
      tentativeOutcomes: body.tentativeOutcomes ?? "",
      piName,
      piDepartment: body.piDepartment ?? "",
      studentsInvolvedCount: body.studentsInvolvedCount ?? null,
      students: body.students ?? [],
      projectStatus,
      dateSanctioned: body.dateSanctioned ?? "",
      dateOfStart: body.dateOfStart ?? "",
      financialYearOfStart: body.financialYearOfStart ?? "",
      totalAmountSanctioned: body.totalAmountSanctioned ?? null,
      recurringAmount: body.recurringAmount ?? null,
      nonRecurringAmount: body.nonRecurringAmount ?? null,
      equipmentProcured: body.equipmentProcured ?? [],
      papersPublished: body.papersPublished ?? [],
      patents: body.patents ?? [],
      studentsProjectsUG: body.studentsProjectsUG ?? null,
      studentsProjectsPG: body.studentsProjectsPG ?? null,
      studentsProjectsPhD: body.studentsProjectsPhD ?? null,
      studentsTrainedCount: body.studentsTrainedCount ?? null,
      externalFundedProposalsApplied: body.externalFundedProposalsApplied ?? null,
      progressReportUrl: body.progressReportUrl ?? "",
      utilizationCertificateUrl: body.utilizationCertificateUrl ?? "",
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_SEED_FUNDING_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { title, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "SEED_FUNDING_PENDING_VERIFICATION", title: "New seed funding project submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted "${title}" for verification`,
        rndLink: "/r-and-d/seed-funding",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/seed-funding POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
