import type { ApprovalRequest } from "@/lib/approvals";
import type { PeriodSubstitution } from "@/types/leave";

// Event Requests: a faculty member asks for permission to attend an event outside the college (External) or to run one
// inside it, such as a hackathon (Internal). One request on the shared approvals engine (src/lib/approvals), approved
// in order by the department's HOD, the Principal and Accounts. Once approved, the faculty adds a work adjustment plan before the event and a participation
// report after it; both live on the same request so its history stays in one place.

export const EVENT_REQUEST_KIND = "FACULTY_EXTERNAL_EVENT";

// COLLEGE_OFFICE was the last stage before Accounts took over. A request raised then still has it in its saved route, so it
// is treated as Accounts everywhere (who decides it, who is told, which inbox it is in).
export type EventRequestStage = "HOD" | "PRINCIPAL" | "ACCOUNTS" | "COLLEGE_OFFICE";

export type EventType = "INTERNAL" | "EXTERNAL";

export const EVENT_TYPE_LABELS: Record<EventType, string> = { INTERNAL: "Internal", EXTERNAL: "External" };

/** Every request clears these, in this order. */
export const EVENT_REQUEST_CHAIN: EventRequestStage[] = ["HOD", "PRINCIPAL", "ACCOUNTS"];

export const EVENT_REQUEST_STAGE_LABELS: Record<EventRequestStage, string> = {
  HOD: "HOD", PRINCIPAL: "Principal", ACCOUNTS: "Accounts", COLLEGE_OFFICE: "Accounts",
};

export const MAX_PHOTOS = 12;

/** The work adjustment plan: who covers each class the faculty member will miss. */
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

export interface EventRequestPayload {
  /** Older requests (all External) have none. */
  eventType?: EventType;
  title: string;
  startDate: string; // YYYY-MM-DD (IST)
  endDate: string;
  venue: string;
  description: string;
  brochureUrl?: string;
  /** External only. */
  registrationFee?: number;
  purpose?: string;
  expectedOutcomes: string;
  /** Internal only. */
  targetAudience?: string;
  accommodation?: boolean;
  /** Internal only: what the event will cost, in rupees. */
  budget?: number;
  facultyName: string;
  department: string;
  plan?: EventRequestPlan;
  report?: EventRequestReport;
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
