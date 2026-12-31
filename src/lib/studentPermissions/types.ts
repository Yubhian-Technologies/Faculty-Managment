import type { ApprovalRequest, KindConfig } from "@/lib/approvals";
import type { StageId } from "@/lib/approvals";
import { stageOptions } from "@/lib/approvals/stages";

export const PERMISSION_KIND = "STUDENT_PERMISSION";

export type PermissionRequesterType = "STUDENT" | "FACULTY";
export type PermissionStage = "CLASS_INCHARGE" | "MENTOR" | "DELEGATED_FACULTY" | "HOD" | "VICE_PRINCIPAL" | "PRINCIPAL";

export const PERMISSION_STAGE_LABELS: Record<PermissionStage, string> = {
  CLASS_INCHARGE: "Class Incharge", MENTOR: "Mentor", DELEGATED_FACULTY: "Specific Faculty", HOD: "Head of Department", VICE_PRINCIPAL: "Vice Principal", PRINCIPAL: "Principal",
};

/**
 * Stages a route may use: the same list whoever raised the request. A faculty-raised group is split by class incharge /
 * mentor when its route names them (create.ts), so each decides only their own students. DELEGATED_FACULTY is the
 * specific faculty member chosen in the same rules (limits.delegatedFaculty); with nobody chosen it is left out.
 */
export function allowedStages(_requesterType: string): PermissionStage[] {
  return ["CLASS_INCHARGE", "MENTOR", "DELEGATED_FACULTY", "HOD", "VICE_PRINCIPAL", "PRINCIPAL"];
}

/** "Class Incharge or Mentor" for an either / or step. */
export const stageName = (stage: string): string =>
  stageOptions(stage).map((s) => PERMISSION_STAGE_LABELS[s as PermissionStage] ?? s).join(" or ");

/** Used until the Principal (or a delegated HOD) configures something else. */
export const defaultRoute = (_requesterType: string): StageId[] => ["HOD"];

/** Proof-after-event deadline: `days` after the LAST covered day (0 = no deadline); `remind` switches the reminders on. */
export interface ProofDueRule { days: number; remind: boolean }
export const DEFAULT_PROOF_DUE: ProofDueRule = { days: 7, remind: true };

export interface PermissionLimits extends Record<string, unknown> {
  /** Longest a single request may run, in calendar days. */
  maxDays: number;
  /** Must a request carry at least one proof document? */
  proofRequired: boolean;
  /** Per permission type (a category id or a group id): is proof required? Beats `proofRequired`; see resolveProofRequired. */
  proofByType?: Record<string, boolean>;
  /** Per permission type (a category id or a group id): is proof collected after the event? */
  proofLaterByType?: Record<string, boolean>;
  /** The college's / department's general proof deadline and reminders (a type entry beats it). See resolveProofDue. */
  proofDue?: ProofDueRule;
  /** Per permission type (a category id or a group id): its own proof deadline and reminders. */
  proofDueByType?: Record<string, ProofDueRule>;
  /** Per permission type: the roles that may raise it (see REQUESTER_ROLES). Absent = anyone who can raise requests. */
  requestersByType?: Record<string, string[]>;
  /** Preferred notice before the first day. Advisory: a shorter one is flagged "late", not refused. */
  advanceNoticeHours: number;
  maxStudentsPerRequest: number;
  /** How many days before today a request may start. Past days are real attendance already taken, so this stays short. */
  maxBackdateDays: number;
  /**
   * Hours each approver level may take before the request moves up to the next level (stage -> hours).
   * A level with no entry has no time limit. The first approval or rejection from the level the request is
   * waiting at closes it; the last level has nobody above it, so its time limit is ignored.
   */
  stageHours?: Record<string, number>;
  /** The faculty member who answers the "Specific Faculty" level (login uid). Department's choice beats the college's. */
  delegatedFaculty?: { uid: string; name: string };
}

// Longest request: a full year by default for every type (31/12/2026); the HOD's decision is the check. A college or
// department may lower it (Student Permissions > Configuration > Longest Request).
export const DEFAULT_LIMITS: PermissionLimits = { maxDays: 366, proofRequired: true, advanceNoticeHours: 24, maxStudentsPerRequest: 100, maxBackdateDays: 7 };

export type PermissionConfig = KindConfig<PermissionLimits>;

/** The student a request covers - denormalised so listings and effects need no joins. */
export interface PermissionStudentRef {
  id: string;
  /** The student's login uid, when they have one - so they can be told the outcome. */
  uid?: string;
  rollNumber: string;
  name: string;
  department: string;
  year: number;
  section: string;
  /** "III B.Tech. II Sem. CSE-D" - added to list responses (classLabels.ts), never saved. */
  classLabel?: string;
  /** Decides which HOD owns this year (a course may not share its first year). Absent on older requests. */
  courseId?: string;
  /** The student's mentor (login uid) when the request was raised - what the mentor's view finds it by. */
  mentorUid?: string;
}

export interface PermissionProof {
  url: string;
  name: string;
  /** Who uploaded it and when - set for documents added after the request was raised (`onBehalf`: someone other than the requester). */
  uploadedBy?: { uid: string; name: string; onBehalf: boolean };
  uploadedAt?: string;
}

/** A request an approver sent back to whoever raised it: nobody can decide it until it is corrected and resubmitted. */
export interface CorrectionState {
  status: "OPEN" | "RESOLVED";
  remark: string;
  requestedBy: { uid: string; name: string };
  requestedAt: string;
  resolvedAt?: string;
}

/** What happens to attendance already recorded under a revoked permission. */
export type PastAttendanceChoice = "KEEP" | "REMOVE";

export type AfterProofStatus = "PENDING" | "SUBMITTED" | "RETURNED" | "VERIFIED" | "REJECTED";

export interface AfterProofState {
  status: AfterProofStatus;
  files: PermissionProof[];
  submittedAt?: string;
  decidedBy?: { uid: string; name: string };
  decidedAt?: string;
  remark?: string;
  /** Last day (YYYY-MM-DD, IST) to upload the proof; absent = no deadline. Set when the permission is approved. */
  dueDate?: string;
  /** True when an approver closed proof collection by marking documents as received without an upload. */
  markedReceived?: boolean;
}

/** Where the event is held. An internal one never needs proof. */
export type EventLocation = "INTERNAL" | "EXTERNAL";

export interface PermissionPayload {
  categoryId: string;
  groupId: string;
  categoryLabel: string;
  otherCategory?: string;
  title: string;
  description: string;
  venue?: string;
  /** Absent on requests raised before this was asked. */
  eventLocation?: EventLocation;
  /** The faculty member the event is under (login uid). Informed and can view; never decides. */
  guideUid?: string;
  guideName?: string;
  fromDate: string; // YYYY-MM-DD (IST)
  toDate: string;
  /** "ALL" = every period on each covered day; otherwise just these period numbers. */
  periods: "ALL" | number[];
  /** Optional per-day periods (class days only). When present it decides each day; `periods` is then the union of them. */
  periodsByDate?: Record<string, "ALL" | number[]>;
  /** The class days in [fromDate, toDate] (holidays / Sundays removed) - what attendance is marked for. */
  coverageDates: string[];
  students: PermissionStudentRef[];
  /** Login uids of the students that have one - an indexable copy so "requests covering me" is one query. */
  studentUids: string[];
  // ── Indexable copies (see indexFields.ts): every listing filters on these in the query, never in memory. ──
  /** Student record ids covered - "requests of these students" is one array-contains-any query. */
  studentIds?: string[];
  /** The department whose HOD owns these students' year (the shared-year manager for a first year, else the branch). */
  ownerDepartment?: string;
  years?: number[];
  /** "<section>|<year>" of each covered student - the class incharge's and the section feed's lookup. */
  sectionKeys?: string[];
  /** Mentors of the covered students. */
  mentorUids?: string[];
  proof: PermissionProof[];
  /** Raised with less than the preferred notice (advisory). */
  late: boolean;
  noticeHours: number;
  /** Class incharge (Section.facultyInchargeUid) for a single-student request, when one is assigned. */
  inchargeUid?: string;
  /** The student's mentor, for a single-student request (the Mentor approval level). */
  mentorUid?: string;
  /** Designated faculty UID for delegated approval stage if configured. */
  delegatedFacultyUid?: string;
  delegatedFacultyName?: string;
  /** When true, approval does not immediately mark attendance; proof is collected/verified after the event. */
  proofLater?: boolean;
  /** State of post-approval proof submission and verification, present once approved with proofLater. */
  afterProof?: AfterProofState;
  /** The deadline rule that applied when the request was raised (the reminders read `remind`; the due date is set on approval). */
  proofDue?: ProofDueRule;
  /** True while approved proof-after-event proof is still to be received or decided - the reminder sweep's one equality query. */
  proofOpen?: boolean;
  /** Set when an approved permission is revoked: it ended from this IST date + time; earlier days and started periods keep their On Duty. */
  revokedFrom?: { date: string; time: string; /** The HOD's choice for attendance already recorded; absent on older revocations (= kept). */ pastAttendance?: PastAttendanceChoice; byUid?: string; byName?: string; at?: string };
  /** Set while an approver has sent the request back for correction (see edit.ts). */
  correction?: CorrectionState;
}

/** The login performing an action, with its CURRENT roles (primary + seats). */
export type { ActingUser } from "@/lib/http/collegeRoute";
export type PermissionRequest = ApprovalRequest<PermissionPayload>;

/** Approvals-engine context: who is acting, with which roles. */
export interface PermissionContext {
  db: FirebaseFirestore.Firestore;
  collegeId: string;
  /** Roles the acting login holds (primary + seats). */
  actorRoles: readonly string[];
  /** Optional per-request override supplied by an approver on APPROVE. */
  proofLaterOverride?: boolean;
  /** On REVOKE: keep or remove the attendance already recorded under the permission (the HOD's explicit choice). */
  revokePast?: PastAttendanceChoice;
  /** On REVOKE: who is revoking, recorded on the request next to the choice. */
  revokeActor?: { uid: string; name: string };
}
