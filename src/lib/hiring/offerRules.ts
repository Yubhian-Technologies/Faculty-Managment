// Pure rules for issuing offer and appointment letters. No Firebase, no clock: the service
// (offerService.ts) loads the facts inside one transaction and asks these functions to judge them.
// See docs/designs/hiring-module-redesign.md (section 10, rows A1, C12) and
// docs/hiring-module-report.md (findings 7.1 and 7.2).

export interface Refusal {
  ok: false;
  status: 400 | 404 | 409;
  code: string;
  message: string;
}

export interface ApplicationFacts {
  id: string;
  status?: string;
  currentStage?: string;
  negotiatedSalary?: number;
  dateOfJoining?: string;
  joiningLetterUrl?: string;
  documentVerification?: { allVerified?: boolean };
  vacancyRequestId?: string;
  /** Set when the candidate declined this application's offer (the post went back to the request). */
  offerDeclinedAt?: unknown;
}

export interface LetterFacts {
  id: string;
  status?: string;
}

const day = (v: string | undefined) => (v ?? "").slice(0, 10);
const refuse = (status: Refusal["status"], code: string, message: string): Refusal => ({ ok: false, status, code, message });

// ─── Offer ───────────────────────────────────────────────────────────────────

export type OfferDecision =
  | { ok: true; kind: "create"; applicationId: string; retakesPost?: true; deviation?: { negotiatedSalary?: number; negotiatedJoining?: string } }
  | { ok: true; kind: "existing"; offerId: string }
  | Refusal;

/**
 * An offer goes only to a candidate the Principal has approved in THAT batch, once. A second request while an offer is
 * still open (double click, two users) returns the first one; once the candidate accepted, it is refused. A rejected
 * offer may be replaced. A different CTC or joining date than the negotiated terms is allowed but flagged.
 */
export function checkOfferIssue(input: {
  applications: ApplicationFacts[];
  offers: LetterFacts[];
  bioDataSubmitted: boolean;
  ctcAnnual: number;
  joiningDate: string;
  /** For a revised offer after a decline: is the candidate now on another request, and how many posts are still open. */
  activeElsewhere?: boolean;
  openPosts?: number;
}): OfferDecision {
  const application = input.applications.find((a) => a.status === "APPROVED" && a.currentStage === "DECISION");
  if (!application) {
    return refuse(409, "NOT_APPROVED", "An offer can be sent only to a candidate the Principal has approved in this interview batch.");
  }
  if (input.offers.some((o) => o.status === "ACCEPTED")) {
    return refuse(409, "OFFER_ACCEPTED", "This candidate has already accepted an offer.");
  }
  const open = input.offers.find((o) => o.status !== "REJECTED");
  if (open) return { ok: true, kind: "existing", offerId: open.id };
  if (!input.bioDataSubmitted) {
    return refuse(409, "BIO_DATA_PENDING", "Candidate has not submitted their bio-data form yet");
  }
  const retakesPost = !!application.offerDeclinedAt;
  if (retakesPost && input.activeElsewhere) {
    return refuse(409, "ATTACHED_ELSEWHERE", "This candidate has since been attached to another hiring request.");
  }
  if (retakesPost && input.openPosts === 0) {
    return refuse(409, "POST_FILLED", "The post has since been filled, so a new offer cannot be sent.");
  }
  const sameCtc = application.negotiatedSalary == null || Number(input.ctcAnnual) === application.negotiatedSalary;
  const sameDate = !application.dateOfJoining || day(input.joiningDate) === day(application.dateOfJoining);
  return {
    ok: true,
    kind: "create",
    applicationId: application.id,
    ...(retakesPost ? { retakesPost: true as const } : {}),
    ...(sameCtc && sameDate ? {} : { deviation: { negotiatedSalary: application.negotiatedSalary, negotiatedJoining: application.dateOfJoining } }),
  };
}

/** Moves between DRAFT and SENT only; an accepted or rejected offer is final (the candidate decision path owns those). */
export function checkOfferStatusChange(current: string | undefined, next: string): { ok: true } | Refusal {
  if (next !== "DRAFT" && next !== "SENT") return refuse(400, "BAD_STATUS", "Status must be DRAFT or SENT.");
  if (current === "ACCEPTED" || current === "REJECTED") {
    return refuse(409, "OFFER_FINAL", "This offer has already been responded to");
  }
  return { ok: true };
}

// ─── Appointment ─────────────────────────────────────────────────────────────

/** An appointment letter follows an accepted offer and a signed joining letter on file, and is written once. */
export function checkAppointmentIssue(input: {
  offers: LetterFacts[];
  applications: ApplicationFacts[];
  appointments: LetterFacts[];
}): { ok: true } | Refusal {
  if (input.appointments.length > 0) {
    return refuse(409, "APPOINTMENT_EXISTS", "An appointment letter has already been generated for this candidate.");
  }
  if (!input.offers.some((o) => o.status === "ACCEPTED")) {
    return refuse(409, "OFFER_NOT_ACCEPTED", "The candidate must accept the offer before an appointment letter can be sent.");
  }
  const application = input.applications.find((a) => a.joiningLetterUrl);
  if (!application) {
    return refuse(409, "JOINING_LETTER_MISSING", "Upload the signed joining letter before the appointment letter.");
  }
  if (application.documentVerification?.allVerified === false) {
    return refuse(409, "DOCS_NOT_VERIFIED", "The candidate's documents are not fully verified yet.");
  }
  return { ok: true };
}
