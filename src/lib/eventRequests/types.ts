import type { ApprovalRequest } from "@/lib/approvals";
import type { PeriodSubstitution } from "@/types/leave";
import type { TrainingEntry } from "@/types";

// Event Requests: a faculty member asks for permission to attend an event outside the college (External) or to run one
// inside it, such as a hackathon (Internal). One request on the shared approvals engine (src/lib/approvals), approved
// in order by the department's HOD, the Principal and Accounts. Once approved, the faculty adds a participation
// report after it; both live on the same request so its history stays in one place.

/** Inbox key of an approved request whose closure waits for Accounts to verify it. */
export const CLOSURE_PENDING_KEY = "CLOSURE|*";

export const EVENT_REQUEST_KIND = "FACULTY_EXTERNAL_EVENT";

// COLLEGE_OFFICE was the last stage before Accounts took over. A request raised then still has it in its saved route, so it
// is treated as Accounts everywhere (who decides it, who is told, which inbox it is in).
export type EventRequestStage = "HOD" | "PRINCIPAL" | "MANAGEMENT" | "ACCOUNTS" | "COLLEGE_OFFICE";

export type EventType = "INTERNAL" | "EXTERNAL";

/** External events only: held in India or abroad. Older requests have none. */
export type EventScope = "NATIONAL" | "INTERNATIONAL";

export const EVENT_SCOPE_LABELS: Record<EventScope, string> = { NATIONAL: "National", INTERNATIONAL: "International" };

export const EVENT_TYPE_LABELS: Record<EventType, string> = { INTERNAL: "Internal", EXTERNAL: "External" };

/** Every request clears these, in this order. */
export const EVENT_REQUEST_CHAIN: EventRequestStage[] = ["HOD", "PRINCIPAL", "ACCOUNTS"];

export const EVENT_REQUEST_STAGE_LABELS: Record<EventRequestStage, string> = {
  HOD: "HOD", PRINCIPAL: "Principal", MANAGEMENT: "Management", ACCOUNTS: "Accounts", COLLEGE_OFFICE: "Accounts",
};

export const MAX_PHOTOS = 12;

/** Legacy: the work adjustment plan older requests carry. No longer added or shown; kept so stored data and edits keep it. */
export interface EventRequestPlan {
  submittedAt: string; // ISO
  entries: PeriodSubstitution[];
  note?: string;
}

/** The participation report, submitted after the event. */
export interface EventRequestReport {
  submittedAt: string; // ISO
  summary: string;
  keyLearnings: string;
  connections: string;
  outcomes: string;
  photos: string[];
}

/** Older requests only: an industry expert invited to an internal event (now the profile entry's resource persons). */
export interface EventGuest { name: string; designation?: string; organization?: string }

/**
 * The request IS the profile's Professional Development & Certifications entry (FDP / Workshop / NPTEL-MOOC / Certification):
 * the fields below are that entry's own. Title, dates, place, National / International and the brochure are kept in the
 * request's own fields (title, startDate, endDate, venue, eventScope, brochureUrl); the role is Conducted for an Internal
 * event and Participated for an External one. See profileEntry.ts, which writes the entry to the profile once approved.
 */
export type EventTraining = Pick<TrainingEntry, "type"> & Partial<Pick<TrainingEntry,
  "pleaseSpecifyType" | "participatedOrConducted" | "certificationType" | "numberOfWeeks" | "modeOfTheProgram" | "beneficiaries" | "totalCount" | "beneficiaryDepartments"
  | "internalCount" | "externalCount" | "coConductingFaculty" | "remark" | "otherDetails"
  | "numberOfResourcePersons" | "resourcePersonsDetails">>;

/**
 * The closing of the event, done by the faculty member who raised the request once the event is over. External: travel and
 * daily allowance. Internal: the bill particulars. Both: the certificate and the outcomes. Submitting it is what adds the
 * event to the faculty profile (with this certificate).
 */
export interface EventRequestClosure {
  /** Accounts verifies every closure: PENDING until then; RETURNED = the faculty member corrects and sends it again. */
  status: "PENDING" | "VERIFIED" | "RETURNED";
  verifiedByName?: string;
  verifiedAt?: string; // ISO
  returnedByName?: string;
  returnReason?: string;
  submittedAt: string; // ISO
  certificateUrl: string;
  outcomes: string;
  travelAllowance?: number; // External, older closures only
  dailyAllowance?: number; // External, older closures only
  bills?: { particulars: string; amount: number; proofUrl?: string; receipt?: Receipt }[]; // Internal
  /** External: the Travelling Expenses Bill. Every blank text is saved as "N/A" (see normalizeTravelBill). */
  travelBill?: TravelBill;
}

export const NA = "N/A";

/**
 * The college's paper receipt, filled in place of a bill that does not exist (an auto, a small shop). It counts as the proof
 * of its line: the amount is always the line's own amount, and the words are worked out from it when it is drawn.
 */
export interface Receipt { date: string /* YYYY-MM-DD */; amount: number; towards: string; recipientName: string }

/** The "other expenses" lines of the bill. Each one with an amount needs its own proof (receipt / bill) uploaded. */
export const OTHER_EXPENSES = [
  ["travellingIncidentals", "Travelling Incidentals"], ["telephone", "Telephone Charges"], ["postage", "Postage & Telegrams"], ["stationery", "Stationery"], ["others", "Others"],
] as const;
export type OtherExpenseKey = (typeof OTHER_EXPENSES)[number][0];

/** One leg of the journey (the bill's first table). Dates are YYYY-MM-DD, times HH:mm, or "N/A". */
export interface TravelJourney {
  departureDate: string; departureTime: string; arrivalDate: string; arrivalTime: string;
  from: string; to: string;
  /** Train / bus fare details with PNR / ticket numbers. */
  ticketDetails: string;
  fare?: number;
  /** This journey's ticket: required when its fare is entered (or a receipt in its place). */
  proofUrl?: string;
  receipt?: Receipt;
}

/** Section 2 of the bill: local conveyance. */
export interface LocalConveyanceLine { date: string; from: string; to: string; distance: string; mode: string; farePaid?: number; purpose: string }

/**
 * The Travelling Expenses Bill an external event is closed with. The header (college, who approved, claimant, purpose) is
 * filled by the server from the request; the "extract" amounts are worked out from the tables, never typed twice.
 */
export interface TravelBill {
  collegeName: string;
  tourApprovedBy: string;
  claimantName: string;
  designation: string;
  purposeOfJourney: string;
  tourAdvance?: number;
  journeys: TravelJourney[];
  placeOfStay: string;
  daysStayed?: number;
  dailyAllowanceRate?: number;
  localConveyance: LocalConveyanceLine[];
  extract: {
    travellingExpenses: number; travellingIncidentals?: number; daOrHotel: number; localConveyance: number;
    telephone?: number; postage?: number; stationery?: number; others?: number; total: number;
  };
  /** The stay (hotel / lodging) bills: required when there is a D.A. / hotel amount. */
  stayProofUrl?: string;
  stayReceipt?: Receipt;
  /** The proof (receipt / bill) of every other-expense line that has an amount. */
  expenseProofs?: Partial<Record<OtherExpenseKey, string>>;
  expenseReceipts?: Partial<Record<OtherExpenseKey, Receipt>>;
  /** The three certificates at the foot of the bill, accepted by the claimant. */
  certified: true;
}

/** One line of an internal event's budget. The total of all lines is the event's budget; it is never copied to the faculty profile. */
export interface BudgetItem { particulars: string; amount: number }

export const budgetTotal = (items: readonly BudgetItem[] | undefined) => (items ?? []).reduce((n, b) => n + b.amount, 0);

/**
 * The Sundry / Salary Advance Requisition: the faculty member asks for part of the event's budget in advance. The
 * requester's name and department are the request's own; the designation and college are copied when it is raised, so the
 * printed form matches what was approved. The Recommended amount, signatures and "For Accounts Use" are filled on paper.
 */
export interface EventAdvance { amount: number; purpose: string; designation: string; collegeName: string }

export interface EventRequestPayload {
  /** Older requests (all External) have none. */
  eventType?: EventType;
  title: string;
  startDate: string; // YYYY-MM-DD (IST)
  endDate: string;
  venue: string;
  /** Older requests only. */
  description?: string;
  brochureUrl?: string;
  /** External only. */
  eventScope?: EventScope;
  registrationFee?: number;
  purpose?: string;
  /** Older requests only. */
  expectedOutcomes?: string;
  /** Internal only. */
  targetAudience?: string;
  accommodation?: boolean;
  /** Internal: people from the college taking part (always asked; when accommodation is needed, those who need a place to stay). */
  accommodationInside?: number;
  /** Internal, only when accommodation is needed: people from outside the college who need a place to stay. */
  accommodationOutside?: number;
  /** Internal only: what the event will cost, in rupees. */
  budget?: number;
  /** How many times the requester changed the request after it was fully approved (each one went through all three approvals again). */
  reRequests?: number;
  /** Whether the event needs a budget. Missing (older requests): Internal yes, External no. */
  budgetNeeded?: boolean;
  /** External events: the estimated budget in rupees. */
  estimatedBudget?: number;
  /** Set only when part of the budget is needed in advance. */
  advance?: EventAdvance;
  /** Internal only: the budget, item by item. Shown through the whole request; not part of the profile entry. */
  budgetItems?: BudgetItem[];
  /** The profile entry this event adds to the faculty profile once fully approved. Older requests have none. */
  training?: EventTraining;
  /** False = the faculty member chose to keep this event off their profile. Missing (older requests) = added. */
  addToProfile?: boolean;
  /** Internal only, optional: industry experts / guests invited. */
  guests?: EventGuest[];
  /** Internal only: the faculty member confirmed no industry experts are invited (smaller events). */
  noGuests?: boolean;
  facultyName: string;
  department: string;
  plan?: EventRequestPlan;
  report?: EventRequestReport;
  closure?: EventRequestClosure;
}

export type EventRequest = ApprovalRequest<EventRequestPayload>;

/** The login performing an action, with its CURRENT roles (primary + seats). */
export interface ActingUser { uid: string; name: string; collegeId: string; roles: readonly string[] }

/** Approvals-engine context: who is acting, with which roles. */
export interface EventRequestContext {
  db: FirebaseFirestore.Firestore;
  collegeId: string;
  actorRoles: readonly string[];
}
