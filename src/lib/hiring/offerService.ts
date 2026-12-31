import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { isActiveApplication } from "./applicationState";
import { positionCategoryOfOffer } from "@/lib/firestore/staffHireProvisioning";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { resolveOfferLetterCcEmails } from "@/lib/firestore/offerLetterCc";
import { applyOfferDecision } from "@/lib/firestore/offerLetterDecision";
import {
  checkAppointmentIssue, checkOfferIssue, checkOfferStatusChange,
  type ApplicationFacts, type LetterFacts, type Refusal,
} from "./offerRules";

// Use cases for the offer / appointment steps of hiring. The judging lives in offerRules.ts (pure); this file loads the
// facts and writes them in ONE transaction, so two requests racing for the same candidate cannot both pass the check
// (Firestore locks the queried range, the loser retries and sees the winner's letter).
// ponytail: the "one letter per candidate and batch" rule is a transactional query, not a lock document; add
// offerLocks/{applicationId} if contention on one candidate ever shows up.

export class HiringError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
const fail = (r: Refusal): never => { throw new HiringError(r.status, r.code, r.message); };

type Actor = { uid: string; name: string };
type Data = Record<string, unknown>;
const forBatch = (docs: { id: string; data: () => Data | undefined }[], batchId: string) =>
  docs.map((d) => ({ id: d.id, ...(d.data() ?? {}) }) as Data & { id: string }).filter((d) => d.batchId === batchId);

export interface IssueOfferInput {
  candidateId: string; batchId: string; candidateName?: string; designation: string; department: string;
  joiningDate: string; ctcAnnual: number; subjects?: string[]; termsAndConditions?: string; deviationReason?: string;
}

/** Sends an offer. Returns the new offer, or the already-open one for a repeat request. */
export async function issueOffer(db: Firestore, collegeId: string, actor: Actor, input: IssueOfferInput) {
  const college = db.collection("colleges").doc(collegeId);
  const { ccEmails, hodUid, position } = await resolveOfferLetterCcEmails(db, collegeId, input.batchId);
  const offerRef = college.collection("offerLetters").doc();
  // Kept on the offer so the account step knows whether this is a faculty or a supporting staff hire.
  const positionCategory = await positionCategoryOfOffer(db, collegeId, { batchId: input.batchId });
  const now = new Date();

  const outcome = await db.runTransaction(async (tx) => {
    const [candidateSnap, appsSnap, offersSnap] = await Promise.all([
      tx.get(college.collection("candidates").doc(input.candidateId)),
      tx.get(college.collection("candidateApplications").where("candidateId", "==", input.candidateId)),
      tx.get(college.collection("offerLetters").where("candidateId", "==", input.candidateId)),
    ]);
    if (!candidateSnap.exists) throw new HiringError(404, "CANDIDATE_NOT_FOUND", "Candidate not found. The record may have been deleted.");

    const applications = forBatch(appsSnap.docs, input.batchId) as unknown as ApplicationFacts[];
    // Only a revised offer after a decline needs these two.
    const declined = applications.find((a) => a.offerDeclinedAt && a.status === "APPROVED");
    const vacancyRef = declined?.vacancyRequestId ? college.collection("vacancyRequests").doc(declined.vacancyRequestId) : null;
    const vacancySnap = vacancyRef ? await tx.get(vacancyRef) : null;
    const openPosts = vacancySnap?.exists ? (vacancySnap.data() as { requiredCount?: number }).requiredCount ?? 0 : undefined;

    const decision = checkOfferIssue({
      activeElsewhere: !!declined && appsSnap.docs.some((d) => d.id !== declined.id && isActiveApplication(d.data())),
      openPosts,
      applications,
      offers: forBatch(offersSnap.docs, input.batchId) as LetterFacts[],
      bioDataSubmitted: !!(candidateSnap.data() as { bioDataSubmitted?: boolean }).bioDataSubmitted,
      ctcAnnual: input.ctcAnnual,
      joiningDate: input.joiningDate,
    });
    if (!decision.ok) return fail(decision);
    if (decision.kind === "existing") return { existing: true as const, id: decision.offerId };

    // Snapshot of the Principal's ticked terms: later edits to the application never change a sent offer.
    const application = applications.find((a) => a.id === decision.applicationId) as (ApplicationFacts & { termsAndConditions?: string[] }) | undefined;
    tx.set(offerRef, {
      id: offerRef.id, collegeId, candidateId: input.candidateId, batchId: input.batchId, applicationId: decision.applicationId,
      candidateName: input.candidateName, designation: input.designation, department: input.department, positionCategory,
      joiningDate: new Date(input.joiningDate), ctcAnnual: input.ctcAnnual, subjects: input.subjects ?? [],
      ...(input.termsAndConditions?.trim() ? { termsAndConditions: input.termsAndConditions.trim() } : {}),
      offeredTerms: application?.termsAndConditions ?? [],
      ...(decision.deviation ? { deviation: { ...decision.deviation, reason: input.deviationReason?.trim() ?? "" } } : {}),
      status: "SENT", generatedBy: actor.name, generatedByUid: actor.uid, generatedAt: now, createdAt: now, updatedAt: now, ccEmails,
    });
    if (decision.retakesPost) {
      tx.update(college.collection("candidateApplications").doc(decision.applicationId), { offerDeclinedAt: FieldValue.delete(), updatedAt: now });
      if (vacancyRef && openPosts) tx.update(vacancyRef, { requiredCount: openPosts - 1, updatedAt: now });
    }
    return { existing: false as const, id: offerRef.id, deviation: decision.deviation };
  });

  if (!outcome.existing) {
    if (hodUid && hodUid !== actor.uid) {
      await college.collection("notifications").add({
        collegeId, toUid: hodUid, type: "OFFER_LETTER_GENERATED", title: "Offer Letter Sent",
        message: `An offer letter has been sent to ${input.candidateName} (${position ?? input.designation}).`,
        link: `/hod/batches/${input.batchId}`, read: false, createdAt: now,
      });
    }
    await writeAuditLogSafe(db, collegeId, {
      action: "OFFER_LETTER_GENERATED", performedBy: actor.uid, performedByName: actor.name, targetId: outcome.id,
      details: { candidateId: input.candidateId, batchId: input.batchId, ctcAnnual: input.ctcAnnual, ...(outcome.deviation ? { deviation: outcome.deviation } : {}) },
    });
  }
  return { id: outcome.id, existing: outcome.existing, ccEmails };
}

/** Staff override on an offer: DRAFT / SENT only move while the offer is open; ACCEPTED / REJECTED go through the one shared decision. */
export async function changeOfferStatus(
  db: Firestore, collegeId: string, actor: Actor, offerId: string,
  body: { status?: string; confirmedDateOfJoining?: string },
): Promise<void> {
  const ref = db.collection("colleges").doc(collegeId).collection("offerLetters").doc(offerId);
  const status = body.status;
  if (status === "ACCEPTED" || status === "REJECTED") {
    const result = await applyOfferDecision(db, collegeId, offerId, {
      decision: status, respondedBy: actor.uid, confirmedDateOfJoining: status === "ACCEPTED" ? body.confirmedDateOfJoining : undefined,
    });
    if (result === "not_found") throw new HiringError(404, "NOT_FOUND", "Offer letter not found. It may have been deleted.");
    if (result === "already_responded") throw new HiringError(409, "ALREADY_RESPONDED", "This offer has already been responded to");
    await writeAuditLogSafe(db, collegeId, { action: "OFFER_RESPONSE_RECORDED_BY_STAFF", performedBy: actor.uid, performedByName: actor.name, targetId: offerId, details: { status } });
    return;
  }
  if (!status) return;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HiringError(404, "NOT_FOUND", "Offer letter not found. It may have been deleted.");
    const check = checkOfferStatusChange((snap.data() as { status?: string }).status, status);
    if (!check.ok) return fail(check);
    tx.update(ref, { status, updatedAt: new Date() });
  });
}

export interface IssueAppointmentInput {
  candidateId: string; batchId: string; candidateName?: string; designation: string; department: string;
  joiningDate: string; ctcAnnual?: number; candidateAddress?: string; termsAndConditions?: string;
}

/** Writes the appointment letter once, after an accepted offer and a joining letter on file. */
export async function issueAppointment(db: Firestore, collegeId: string, actor: Actor, input: IssueAppointmentInput) {
  const college = db.collection("colleges").doc(collegeId);
  const { ccEmails } = await resolveOfferLetterCcEmails(db, collegeId, input.batchId);
  const ref = college.collection("appointmentLetters").doc();
  const now = new Date();

  await db.runTransaction(async (tx) => {
    const [offersSnap, appsSnap, lettersSnap] = await Promise.all([
      tx.get(college.collection("offerLetters").where("candidateId", "==", input.candidateId)),
      tx.get(college.collection("candidateApplications").where("candidateId", "==", input.candidateId)),
      tx.get(college.collection("appointmentLetters").where("candidateId", "==", input.candidateId)),
    ]);
    const check = checkAppointmentIssue({
      offers: forBatch(offersSnap.docs, input.batchId) as LetterFacts[],
      applications: forBatch(appsSnap.docs, input.batchId) as unknown as ApplicationFacts[],
      appointments: forBatch(lettersSnap.docs, input.batchId) as LetterFacts[],
    });
    if (!check.ok) return fail(check);
    tx.set(ref, {
      id: ref.id, collegeId, candidateId: input.candidateId, candidateName: input.candidateName, batchId: input.batchId,
      designation: input.designation, department: input.department, joiningDate: new Date(input.joiningDate),
      ...(input.ctcAnnual != null ? { ctcAnnual: input.ctcAnnual } : {}),
      ...(input.candidateAddress?.trim() ? { candidateAddress: input.candidateAddress.trim() } : {}),
      ...(input.termsAndConditions?.trim() ? { termsAndConditions: input.termsAndConditions.trim() } : {}),
      status: "SENT", generatedBy: actor.name, generatedByUid: actor.uid, generatedAt: now,
    });
  });

  await writeAuditLogSafe(db, collegeId, {
    action: "APPOINTMENT_LETTER_GENERATED", performedBy: actor.uid, performedByName: actor.name, targetId: input.candidateId,
    details: { candidateName: input.candidateName, designation: input.designation, department: input.department, batchId: input.batchId },
  });
  return { id: ref.id, ccEmails };
}
