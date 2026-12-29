export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem } from "@/lib/research/inputRules";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { innovationMissingFields, innovationMissingMessage } from "@/lib/research/innovationValidation";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import type {
  InnovationFacultyItem, InnovationType, InnovatorType, PublicationStatus, UserRole,
} from "@/types";

const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("innovations");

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
    console.error("[college/innovations GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface InnovationBody {
  uid?: string;
  academicYear?: string;
  innovatorType?: InnovatorType;
  facultyInvolvedCount?: number;
  facultyMembers?: InnovationFacultyItem[];
  studentName?: string;
  studentRegdNo?: string;
  studentYearOfStudy?: string;
  studentDepartment?: string;
  facultyMentorName?: string;
  innovationTitle?: string;
  innovationType?: InnovationType;
  problemStatement?: string;
  briefDescription?: string;
  trlLevel?: string;
  prototypeDeveloped?: "YES" | "NO";
  prototypeDetails?: string;
  businessModelDeveloped?: "YES" | "NO";
  businessModelDetails?: string;
  startupFormed?: "YES" | "NO";
  startupName?: string;
  incubationName?: string;
  yuktiId?: string;
  verifiedRecommendedYukti?: "YES" | "NO";
  yuktiScreenshotUrl?: string;
  presentedInCompetition?: "YES" | "NO";
  competitionName?: string;
  organizedBy?: string;
  remarks?: string;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as InnovationBody;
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
    const { academicYear, innovatorType, innovationTitle, innovationType } = body;

    if (!uid || !academicYear || !innovatorType || !innovationTitle || !innovationType) {
      return NextResponse.json(
        { error: "uid, academicYear, innovatorType, innovationTitle and innovationType are required" },
        { status: 400 }
      );
    }

    // Everything the form marks required (not just the five above), so a request that skips the form is refused too.
    const missing = innovationMissingFields(body);
    if (missing.length > 0) {
      return NextResponse.json({ error: innovationMissingMessage(missing), missing }, { status: 400 });
    }

    const db = getAdminDb();
    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Innovation records can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("innovations").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      academicYear,
      innovatorType,
      facultyInvolvedCount: body.facultyInvolvedCount ?? null,
      facultyMembers: body.facultyMembers ?? [],
      studentName: body.studentName ?? "",
      studentRegdNo: body.studentRegdNo ?? "",
      studentYearOfStudy: body.studentYearOfStudy ?? "",
      studentDepartment: body.studentDepartment ?? "",
      facultyMentorName: body.facultyMentorName ?? "",
      innovationTitle,
      innovationType,
      problemStatement: body.problemStatement ?? "",
      briefDescription: body.briefDescription ?? "",
      trlLevel: body.trlLevel ?? "",
      prototypeDeveloped: body.prototypeDeveloped ?? null,
      prototypeDetails: body.prototypeDetails ?? "",
      businessModelDeveloped: body.businessModelDeveloped ?? null,
      businessModelDetails: body.businessModelDetails ?? "",
      startupFormed: body.startupFormed ?? null,
      startupName: body.startupName ?? "",
      incubationName: body.incubationName ?? "",
      yuktiId: body.yuktiId ?? "",
      verifiedRecommendedYukti: body.verifiedRecommendedYukti ?? null,
      yuktiScreenshotUrl: body.yuktiScreenshotUrl ?? "",
      presentedInCompetition: body.presentedInCompetition ?? null,
      competitionName: body.competitionName ?? "",
      organizedBy: body.organizedBy ?? "",
      remarks: body.remarks ?? "",
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_INNOVATION_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { title: innovationTitle, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "INNOVATION_PENDING_VERIFICATION", title: "New innovation record submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted "${innovationTitle}" for verification`,
        rndLink: "/r-and-d/innovations",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/innovations POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
