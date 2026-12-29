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
import { finalizeFacultyConsultants } from "@/lib/research/finalizeConsultants";
import { validateConsultancyBody } from "@/lib/research/validateConsultancyProject";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import { CONSULTANCY_CATEGORIES, CONSULTANCY_CLIENT_TYPES, CONSULTANCY_DELIVERABLES } from "@/lib/research/consultancyProjectOptions";
import type {
  ConsultancyCategory, ConsultancyClientType, ConsultancyDeliverable, PublicationStatus, UserRole,
} from "@/types";

// Same eligible-roles list as publications - only staff who can plausibly
// lead a consultancy project record.
const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("consultancyProjects");

    // R&D manages every record (optionally drilling into one uid); everyone
    // else only ever sees their own.
    // Three different reads share this endpoint: R&D's review queue (the page
    // asks with ?scope=all), R&D looking at one person's module page (?uid=),
    // and anyone - R&D included - looking at their OWN My Work module page,
    // which is the default and must never widen. See wantsWholeCollege.
    const isRnD = holdsRole(session, "R_AND_D");
    const uidFilter = isRnD ? searchParams.get("uid") : null;
    const wholeCollege = !uidFilter && wantsWholeCollege(request, isRnD);
    const viewingOthers = wholeCollege || !!uidFilter;
    // Own rows also include the projects that name this person as a consultant - see fetchOwnAndCoListed.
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
    console.error("[college/consultancy-projects GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface ConsultancyProjectBody {
  uid?: string;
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
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as ConsultancyProjectBody;
    // Self-submission can only ever credit the submitter's own login - any
    // `uid` in the body is ignored for everyone except R&D, who is recording
    // it on someone else's behalf.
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
    const { title, clientName, problemStatement, startDate } = body;
    const clientType = body.clientType && CONSULTANCY_CLIENT_TYPES.includes(body.clientType) ? body.clientType : undefined;
    const consultancyCategory = body.consultancyCategory && CONSULTANCY_CATEGORIES.includes(body.consultancyCategory) ? body.consultancyCategory : undefined;
    const deliverables = (body.deliverables ?? []).filter((d) => CONSULTANCY_DELIVERABLES.includes(d));

    if (!uid || !title || !clientName || !clientType || !consultancyCategory || !problemStatement || !startDate) {
      return NextResponse.json(
        { error: "uid, title, clientName, clientType, consultancyCategory, problemStatement and startDate are required" },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const consultants = await finalizeFacultyConsultants(db, session.collegeId, body.facultyConsultantIds ?? []);
    if ("error" in consultants) return NextResponse.json({ error: consultants.error }, { status: 400 });
    const validationError = validateConsultancyBody({ ...body, deliverables }, consultants.fields.facultyConsultants.length);
    if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Consultancy projects can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("consultancyProjects").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      // R&D is the verifying authority itself - anything it adds directly is
      // already official. Everyone else's own submission needs R&D's review
      // before it counts as an official record.
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      title,
      ...consultants.fields,
      department: body.department ?? "",
      clientName,
      clientType,
      consultancyCategory,
      problemStatement,
      projectStatus: body.projectStatus === "ONGOING" || body.projectStatus === "COMPLETED" ? body.projectStatus : null,
      startDate,
      endDate: body.endDate ?? "",
      durationMonths: body.durationMonths ?? null,
      consultancyAmount: body.consultancyAmount ?? null,
      amountReceived: body.amountReceived ?? null,
      amountReceivedDate: body.amountReceivedDate ?? "",
      institutionalInfrastructureUsage: body.institutionalInfrastructureUsage ?? null,
      hoursSpentDuringAcademicHours: body.hoursSpentDuringAcademicHours ?? null,
      institutionalShare: body.institutionalShare ?? null,
      facultyShare: body.facultyShare ?? null,
      facultyShareProofUrl: body.facultyShareProofUrl ?? "",
      deliverables,
      completionReportUrl: body.completionReportUrl ?? "",
      incomeSupportingDocUrl: body.incomeSupportingDocUrl ?? "",
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_CONSULTANCY_PROJECT_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { title, clientName, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "CONSULTANCY_PROJECT_PENDING_VERIFICATION", title: "New consultancy project submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted "${title}" for verification`,
        rndLink: "/r-and-d/consultancy-projects",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/consultancy-projects POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
