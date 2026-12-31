// Shared by the staff "Mark Accepted/Rejected" override (offer-letters/[id]
// PATCH) and the candidate's own public acceptance form (public/offer-acceptance
// POST) - both routes must go through this so a candidate's submission and a
// staff override can never race into a double-write (e.g. Office marks
// REJECTED right as the candidate's already-open tab submits ACCEPTED). The
// transaction only ever applies the decision once, from the SENT state.

export type OfferDecisionResult = "applied" | "not_found" | "already_responded";

export async function applyOfferDecision(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  offerId: string,
  params: {
    decision: "ACCEPTED" | "REJECTED";
    respondedBy: "CANDIDATE" | string;
    termsAccepted?: boolean;
    confirmedDateOfJoining?: string;
  }
): Promise<OfferDecisionResult> {
  const now = new Date();
  const collegeRef = db.collection("colleges").doc(collegeId);
  const letterRef = collegeRef.collection("offerLetters").doc(offerId);

  return db.runTransaction(async (tx): Promise<OfferDecisionResult> => {
    const letterSnap = await tx.get(letterRef);
    if (!letterSnap.exists) return "not_found";

    const letter = letterSnap.data() as { status?: string; candidateId?: string; batchId?: string };
    if (letter.status !== "SENT") return "already_responded";

    // All reads must happen before any writes in a transaction - resolve the
    // faculty doc (if any) now, apply it in the write phase below.
    let facultyRef: FirebaseFirestore.DocumentReference | null = null;
    let facultyCurrentStatus: string | undefined;
    if (params.decision === "ACCEPTED" && letter.candidateId) {
      const facultySnap = await tx.get(
        collegeRef.collection("facultyMembers").where("candidateId", "==", letter.candidateId).limit(1)
      );
      if (!facultySnap.empty) {
        facultyRef = facultySnap.docs[0].ref;
        facultyCurrentStatus = (facultySnap.docs[0].data() as { status?: string }).status;
      }
    }

    // A declined offer gives the post back: the Principal's approval had taken it off the request's open count.
    // The application keeps its APPROVED decision (a revised offer may still follow) but is marked declined, which
    // frees the candidate for another request.
    let declined: FirebaseFirestore.DocumentSnapshot | undefined;
    let vacancy: FirebaseFirestore.DocumentSnapshot | undefined;
    if (params.decision === "REJECTED" && letter.candidateId) {
      const apps = await tx.get(collegeRef.collection("candidateApplications").where("candidateId", "==", letter.candidateId));
      declined = apps.docs.find((d) => {
        const a = d.data() as { batchId?: string; status?: string; offerDeclinedAt?: unknown };
        return a.batchId === letter.batchId && a.status === "APPROVED" && !a.offerDeclinedAt;
      });
      const vacancyId = (declined?.data() as { vacancyRequestId?: string } | undefined)?.vacancyRequestId;
      if (vacancyId) vacancy = await tx.get(collegeRef.collection("vacancyRequests").doc(vacancyId));
    }

    const updates: Record<string, unknown> = {
      status: params.decision,
      respondedAt: now,
      respondedBy: params.respondedBy,
      updatedAt: now,
    };
    if (params.termsAccepted) updates.termsAcceptedAt = now;
    if (params.confirmedDateOfJoining) updates.candidateConfirmedJoiningDate = params.confirmedDateOfJoining;
    tx.update(letterRef, updates);
    if (declined) tx.update(declined.ref, { offerDeclinedAt: now, updatedAt: now });
    if (vacancy?.exists) {
      const open = (vacancy.data() as { requiredCount?: number }).requiredCount ?? 0;
      tx.update(vacancy.ref, { requiredCount: open + 1, updatedAt: now });
    }

    // Candidate formally accepted -> mark them APPROVED and flip the faculty
    // record (provisioned as INTERVIEW_DONE when the offer was sent) to ACTIVE.
    // Only if it's still INTERVIEW_DONE - if staff already hand-set the
    // record to something else (e.g. Retainership) while the offer sat SENT,
    // this must not stomp that back to Active.
    if (params.decision === "ACCEPTED" && letter.candidateId) {
      tx.update(collegeRef.collection("candidates").doc(letter.candidateId), { status: "APPROVED", updatedAt: now });
      if (facultyRef && facultyCurrentStatus === "INTERVIEW_DONE") tx.update(facultyRef, { status: "ACTIVE", updatedAt: now });
    }

    return "applied";
  });
}
