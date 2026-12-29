export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validatePhdInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import type {
  PhdAwardNature, PhdAwardType, PhdFellowshipType, PhdGuideStatus, PhdRecognizedSupervisor,
  PublicationStatus, SeedFundingPaperItem, SeedFundingPatentItem, UserRole,
} from "@/types";

const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const { searchParams } = new URL(request.url);

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("phdSupervisions");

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
    console.error("[college/phd-supervision GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

interface PhdSupervisionBody {
  uid?: string;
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
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody) ?? validatePhdInput(rawBody as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as PhdSupervisionBody;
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
    const { recognizedSupervisor, guideStatus, scholarName } = body;

    if (!uid || !recognizedSupervisor || !guideStatus || !scholarName) {
      return NextResponse.json(
        { error: "uid, recognizedSupervisor, guideStatus and scholarName are required" },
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
      return NextResponse.json({ error: "Ph.D. supervision records can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("phdSupervisions").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      recognizedSupervisor,
      otherUniversityName: body.otherUniversityName ?? "",
      guideStatus,
      scholarName,
      scholarDepartment: body.scholarDepartment ?? "",
      scholarAffiliation: body.scholarAffiliation ?? "",
      scholarPhone: body.scholarPhone ?? "",
      yearOfAllocation: body.yearOfAllocation ?? "",
      allotmentOrderUrl: body.allotmentOrderUrl ?? "",
      yearsCompleted: body.yearsCompleted ?? null,
      degreeAwarded: body.degreeAwarded ?? null,
      dateOfAward: body.dateOfAward ?? "",
      awardedDegreeProofUrl: body.awardedDegreeProofUrl ?? "",
      papersPublished: body.papersPublished ?? [],
      patents: body.patents ?? [],
      fellowshipReceived: body.fellowshipReceived ?? null,
      fellowshipType: body.fellowshipType ?? null,
      fellowshipName: body.fellowshipName ?? "",
      fellowshipAmount: body.fellowshipAmount ?? null,
      awardsReceived: body.awardsReceived ?? null,
      awardName: body.awardName ?? "",
      awardType: body.awardType ?? null,
      awardNature: body.awardNature ?? null,
      awardDetails: body.awardDetails ?? "",
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PHD_SUPERVISION_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { scholarName, uid } });

    await notifyReviewer(db, session.collegeId, route, {
        type: "PHD_SUPERVISION_PENDING_VERIFICATION", title: "New Ph.D. supervision record submitted for verification",
        message: `${owner.name ?? "A staff member"} submitted a supervision record for "${scholarName}" for verification`,
        rndLink: "/r-and-d/phd-supervision",
      });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/phd-supervision POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
