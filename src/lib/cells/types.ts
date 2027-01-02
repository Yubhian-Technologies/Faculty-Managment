import type { ApprovalRequest } from "@/lib/approvals";
import type { EventSong } from "@/lib/songs/types";

// Cells (IIC, GDG, VSSC ...) sit under the college's one Statutory Body. Faculty form a cell by a request (their HOD, then the
// Principal); its Faculty Head names Department Coordinators; a coordinator raises events for their department (Faculty Head,
// then HOD; the Principal only sees it), the Head raises whole-college events (Principal only). Both kinds run on the shared
// approvals engine (src/lib/approvals).

export const STATUTORY_BODY_NAME = "Statutory Body";

export const CELL_FORMATION_KIND = "CELL_FORMATION";
export const CELL_EVENT_KIND = "CELL_EVENT";

export type CellStage = "HEAD" | "HOD" | "PRINCIPAL";
export const CELL_STAGE_LABELS: Record<CellStage, string> = { HEAD: "Faculty Head", HOD: "HOD", PRINCIPAL: "Principal" };

/** The login performing an action, with its CURRENT roles (primary + seats). */
export interface CellActor { uid: string; name: string; collegeId: string; roles: readonly string[] }

export interface CellContext { db: FirebaseFirestore.Firestore; collegeId: string; actorRoles: readonly string[] }

export interface Cell {
  id: string; // the id of the formation request it was created from
  name: string;
  shortName: string;
  description: string;
  headUid: string;
  headFacultyId: string;
  headName: string;
  headDepartment: string;
  status: "ACTIVE" | "INACTIVE";
  createdFromRequestId: string;
  createdAt: string; // ISO
}

/** A faculty member named by the Faculty Head to raise events of their own department for the cell. */
export interface CellCoordinator {
  id: string; // `${cellId}__${facultyId}`
  cellId: string;
  facultyId: string;
  uid: string;
  name: string;
  department: string;
  active: boolean;
  addedAt: string; // ISO
}

export interface CellFormationPayload {
  name: string;
  shortName: string;
  purpose: string;
  objectives: string;
  notes?: string;
  facultyName: string;
  department: string;
}

export type CellEventAudience = "DEPARTMENT" | "COLLEGE";

/** The part an official plays at an event. */
export const OFFICIAL_ROLES = ["Speaker", "Chief Guest", "Guest of Honour", "Judge", "Mentor", "Moderator", "Panelist", "Resource Person"] as const;
export const CELL_EVENT_TYPES = ["WORKSHOP", "SEMINAR", "HACKATHON", "CONTEST", "TALK", "TRAINING", "CULTURAL", "OTHER"] as const;
export type CellEventType = (typeof CELL_EVENT_TYPES)[number];
export const CELL_EVENT_MODES = ["OFFLINE", "ONLINE", "HYBRID"] as const;

/** What the tabs of the event form hold: Details, Schedule, Media, Content, Eligibility, Officials, FAQs, Rules. */
export interface CellEventPayload {
  cellId: string;
  cellName: string;
  audience: CellEventAudience;
  /** The department a department event is for (its coordinator's own); absent for a whole-college event. */
  department?: string;
  facultyName: string;
  // Details
  title: string;
  eventType: CellEventType;
  mode: (typeof CELL_EVENT_MODES)[number];
  description: string;
  // Schedule ("YYYY-MM-DDTHH:mm", IST)
  startAt: string;
  endAt: string;
  venue: string;
  // Media
  bannerUrl?: string;
  logoUrl?: string;
  // Content
  tags: string[];
  highlights: string[];
  outcomes: string;
  // Eligibility
  years: number[];
  departments: string[];
  capacity?: number;
  // Officials
  organiser: string;
  coOrganiser?: string;
  facilitator?: string;
  /** Guests, speakers, judges... `designation` / `organisation` are kept for events saved before the richer form. */
  resourcePersons: { name: string; role?: string; email?: string; bio?: string; expertise?: string; profileUrl?: string; linkedinUrl?: string; designation?: string; organisation?: string }[];
  // FAQs, Rules
  faqs: { question: string; answer: string }[];
  rules: string[];
  /** Songs to be played, copied from the campus song list; absent on events without any. */
  songs?: EventSong[];
}

export type CellFormationRequest = ApprovalRequest<CellFormationPayload>;
export type CellEventRequest = ApprovalRequest<CellEventPayload>;
