// Visitor passes (lib/visitorPasses): a pass for an outsider entering the college.
//  - STAFF: a Faculty member / HOD / VP / Principal / College Office applies for an expected visitor; the College
//    Admin's routing decides who approves (or no approval = issued at once).
//  - WALK_IN: created at the gate by the Visitor Pass Admin for someone who arrived with a purpose, or who knows a
//    staff member who wasn't told - issued and let in at once, the host notified.
// Three scans: the gate lets the visitor IN, the host scans when they meet (MET), the gate lets them OUT. The desk
// may mark MET for the host with a reason.

export type VisitorPassKind = "STAFF" | "WALK_IN";
export type VisitorPassStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "REVOKED";
export type VisitorMovement = "NONE" | "ENTERED" | "MET" | "EXITED";
export type VisitorApprovalStage = "NONE" | "HOD" | "VICE_PRINCIPAL" | "PRINCIPAL";
/** Who may apply, highest first (someone holding several roles goes by the highest). */
export const VISITOR_APPLICANT_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE", "PANEL_MEMBER"] as const;
export type VisitorApplicantRole = (typeof VISITOR_APPLICANT_ROLES)[number];

/** An office a walk-in can be sent to: everyone holding the role (an HOD: of that department). */
export const VISITOR_OFFICE_ROLES = [
  "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD", "EXAM_CELL", "ACADEMICS", "T_AND_P", "PLACEMENT_DEPT",
  "LIBRARY", "HOSTEL", "HR", "COLLEGE_ACCOUNTS", "PD", "WEBMASTER", "IQAC_COORDINATOR",
] as const;
export type VisitorOfficeRole = (typeof VISITOR_OFFICE_ROLES)[number];

/** How the visitor arrives; a vehicle number is asked only for a 2- / 4-wheeler. */
export const VISITOR_COMING_VIA = ["WALK", "TWO_WHEELER", "FOUR_WHEELER", "AUTO_CAB", "BUS"] as const;
export type VisitorComingVia = (typeof VISITOR_COMING_VIA)[number];
export const COMING_VIA_LABEL: Record<VisitorComingVia, string> = {
  WALK: "On Foot", TWO_WHEELER: "2-Wheeler", FOUR_WHEELER: "4-Wheeler", AUTO_CAB: "Auto / Cab", BUS: "Bus",
};
export const hasOwnVehicle = (v: VisitorComingVia | undefined | null) => v === "TWO_WHEELER" || v === "FOUR_WHEELER";

export type VisitorHost =
  | { kind: "PERSON"; uid: string; name: string; department?: string | null }
  | { kind: "OFFICE"; role: VisitorOfficeRole; department?: string | null; label: string };

export interface VisitorPassSettings {
  routing: Record<VisitorApplicantRole, VisitorApprovalStage>;
  gates: string[];
  /** The longest a pass may run, in days (1 = the visit date only). */
  maxDays: number;
  /** Send the pass to the visitor on WhatsApp when issued (needs the Super Admin's template). */
  whatsapp: boolean;
  updatedAt?: string;
  updatedByName?: string;
}

export interface VisitorScan { at: string; byUid: string; byName: string; gate?: string | null; override?: string | null }
export interface VisitorHistoryEntry { at: string; byUid: string; byName: string; action: string; note?: string | null }

export interface VisitorPass {
  id: string;
  collegeId: string;
  kind: VisitorPassKind;
  /** VP-YYYYMMDD-NNN, given when issued. */
  passNumber: string | null;
  /** The secret in the visitor's link / QR (visitorPassCodes/{code}); given when issued. */
  code: string | null;
  /** people = the visitor + accompanying visitors. about / comingVia: missing on passes made before they existed. */
  visitor: { name: string; mobile: string; purpose: string; people: number; vehicle: string | null; about?: string | null; comingVia?: VisitorComingVia; photoPath?: string | null };
  applicant: { uid: string; name: string; role: string; department: string | null };
  host: VisitorHost;
  /** Who can scan MET and sees "Visitors to Meet" (a person, or the office's holders when created). */
  hostUids: string[];
  /** Valid on each day from validFrom to validTo (YYYY-MM-DD, IST), between fromTime and toTime (HH:MM). */
  validFrom: string; validTo: string; fromTime: string; toTime: string;
  status: VisitorPassStatus;
  movement: VisitorMovement;
  approval: { stage: VisitorApprovalStage; approverUids: string[]; decidedBy?: { uid: string; name: string } | null; decidedAt?: string | null; remark?: string | null };
  scans: { in?: VisitorScan | null; met?: VisitorScan | null; out?: VisitorScan | null };
  history: VisitorHistoryEntry[];
  whatsapp?: { status: "SENT" | "FAILED" | "SKIPPED"; messageId?: string | null; error?: string | null; attempt?: number; at: string } | null;
  /** Every IST date the pass is valid on (for the day's register / gate lists). */
  dates: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** What the visitor's own link shows - never the mobile number or anyone's uid. */
export interface PublicVisitorPass {
  passNumber: string; visitorName: string; people: number; hostLabel: string; collegeName: string; purpose: string;
  validFrom: string; validTo: string; fromTime: string; toTime: string;
  state: "VALID_NOW" | "NOT_YET" | "EXPIRED" | "INSIDE" | "MET" | "LEFT" | "CANCELLED" | "REVOKED" | "PENDING" | "REJECTED";
  serverTime: string;
}
