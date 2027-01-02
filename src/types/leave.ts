import type { Timestamp } from "firebase/firestore";
import type { DayOfWeek } from "./teaching";

// ─────────────────────────────────────────────────────────────────────────────
// Leave Module - from-scratch rebuild.
//
// Three leave profiles:
//  - "vacation"      (teaching faculty)     -> CL, SL, SCL, EL, OD (+ Other)
//  - "non-vacation"  (technical/non-technical supporting staff) -> CL, SL, EL, OD (+ Other)
//  - "new-joining"   (anyone, regardless of teaching status, until they cross
//                     the college's configured years-of-service threshold)
//                     -> CL, OD only
//
// "new-joining" is never stored - it's computed live from
// (years since EmployeeLeaveProfile.dateOfJoining) vs the college's
// newJoiningYears setting (see computeEffectiveCategory in lib/leave/categoryEngine).
// The moment the threshold is crossed, the profile's stored staffCategory
// (vacation/non-vacation) takes over automatically.
//
// "Other" is not a balance-tracked leave type - it's a catch-all reason a
// requester picks when none of the above fit. The HOD tags it paid/unpaid
// (LeaveRequest.isPaidLeave) and forwards it to the Principal for the final
// decision, instead of approving/rejecting it directly (see
// LeaveRequest.isOtherRequest). Standard types (CL/SL/SCL/EL/OD), by
// contrast, are decided by the HOD alone - approval there is final.
//
// Collections: root `leaveTypes`, colleges/{id}/employeeLeaveProfiles,
//              colleges/{id}/leaveBalances, colleges/{id}/leaveRequests
// ─────────────────────────────────────────────────────────────────────────────

export type LeaveTypeCode = "CL" | "SL" | "SCL" | "EL" | "OD" | "SH";

export const LEAVE_TYPE_LABELS: Record<LeaveTypeCode, string> = {
  CL: "Casual Leave",
  SL: "Sick Leave",
  SCL: "Special Casual Leave",
  EL: "Earned Leave",
  OD: "On Duty",
  SH: "Summer Vacation",
};

export type StaffCategory = "vacation" | "non-vacation";
export type EffectiveLeaveCategory = "new-joining" | StaffCategory;

export const EFFECTIVE_CATEGORY_LABELS: Record<EffectiveLeaveCategory, string> = {
  "new-joining": "New Joiners",
  vacation: "Vacation Staff",
  "non-vacation": "Non-Vacation Staff",
};

// Display order for the category tab strip shared by the Leave History
// register and the Leave Approvals queue.
export const EFFECTIVE_CATEGORY_ORDER: EffectiveLeaveCategory[] = ["new-joining", "vacation", "non-vacation"];

export interface LeaveTypeCarryForwardRule {
  enabled: boolean;
  cap?: number; // total balance (base + carried) never exceeds this - undefined = uncapped
}

// Who a supporting document for this reason should go to - e.g. an
// exam-duty reason routes to Exam Cell instead of the requester's own HOD.
// HOD is the default whenever a reason doesn't set this explicitly (see
// resolveLeaveTypes.ts's normalizeReasonOptions).
export type LeaveProofRouteTarget = "HOD" | "EXAM_CELL";

export interface LeaveReasonOption {
  label: string;
  proofRoutedTo?: LeaveProofRouteTarget;
}

export interface LeaveTypeRules {
  daysPerYear?: number;   // undefined when unlimited is true
  unlimited?: boolean;    // OD only - no balance is tracked, history is shown instead
  eligibleCategories: EffectiveLeaveCategory[];
  // Everything below is a per-college override on top of the built-in seed
  // (LEAVE_TYPE_SEED) - see lib/leave/resolveLeaveTypes.ts. Undefined means
  // "use the seed's default", so an existing college that never touches
  // Settings > Leave Policy keeps behaving exactly as before.
  entitlementByCategory?: Partial<Record<EffectiveLeaveCategory, number>>; // overrides daysPerYear for a specific category (EL's own vacation/non-vacation split, generalized)
  carryForward?: LeaveTypeCarryForwardRule;
  halfDayAllowed?: boolean;
  // Ordered dropdown options offered on the Apply form for this type. Each
  // reason optionally names where its supporting proof should be routed
  // (see LeaveReasonOption) - defaults to HOD when unset.
  reasonOptions?: LeaveReasonOption[];
  allowCustomReason?: boolean;   // whether "Other" + free text is offered alongside reasonOptions
  maxConsecutiveDays?: number;   // longest single request (calendar span, not working-day count)
  minAdvanceNoticeDays?: number; // fromDate must be at least this many days out from today
  maxRequestsPerMonth?: number;  // frequency cap, independent of the annual day balance
  eligibleGenders?: ("Male" | "Female" | "Other")[];
  escalateAfterDays?: number;       // beyond this many days, route straight to Principal even if this type is normally HOD-final
  maxLopDaysBeforeEscalation?: number; // beyond this many projected Loss-of-Pay days, likewise escalate past HOD
}

// The rules the Super Admin can set for every college (Super Admin > Settings > Leave Policy) - each one either a
// group default (a college may change it) or LOCKED (the same for every college). See lib/leave/groupLeavePolicy.ts.
// "reasons" covers reasonOptions + allowCustomReason together.
export type LeaveRuleField =
  | "entitlementByCategory" | "carryForward" | "halfDayAllowed" | "maxConsecutiveDays" | "minAdvanceNoticeDays"
  | "maxRequestsPerMonth" | "escalateAfterDays" | "maxLopDaysBeforeEscalation" | "eligibleGenders" | "reasons";
export const LEAVE_RULE_FIELDS: LeaveRuleField[] = [
  "entitlementByCategory", "carryForward", "halfDayAllowed", "maxConsecutiveDays", "minAdvanceNoticeDays",
  "maxRequestsPerMonth", "escalateAfterDays", "maxLopDaysBeforeEscalation", "eligibleGenders", "reasons",
];
export const LEAVE_RULE_FIELD_LABELS: Record<LeaveRuleField, string> = {
  entitlementByCategory: "Days per year", carryForward: "Carry forward", halfDayAllowed: "Half day",
  maxConsecutiveDays: "Max consecutive days", minAdvanceNoticeDays: "Min advance notice", maxRequestsPerMonth: "Max requests / month",
  escalateAfterDays: "Escalate after (days)", maxLopDaysBeforeEscalation: "Escalate on Loss-of-Pay", eligibleGenders: "Eligible gender",
  reasons: "Reason dropdown",
};

/** systemSettings/leavePolicy - the Super Admin's leave rules for every college. */
export interface GroupLeavePolicy {
  /** Group values per leave type (a field missing = the built-in default). */
  rules: Partial<Record<LeaveTypeCode, LeaveTypeRuleOverride>>;
  /** Fields of each type locked for every college (a college's own value is ignored and can't be saved). */
  locked: Partial<Record<LeaveTypeCode, LeaveRuleField[]>>;
  updatedAt?: unknown;
  updatedByName?: string;
}

// A Principal-editable subset of LeaveTypeRules stored per college (see
// FacultyNorms.leaveTypeRuleOverrides in types/core.ts). eligibleCategories is
// the one LeaveTypeRules field never set here - see resolveLeaveTypes.ts.
export type LeaveTypeRuleOverride = Partial<LeaveTypeRules>;

// A date range during which a leave type (or, with appliesToTypes omitted,
// every type) can't be applied for - e.g. exam week, admission season.
// Doc-less: stored as a plain array on FacultyNorms, same convention as
// leaveApprovalRouting, since a college only ever has a handful of these.
export interface LeaveBlackoutWindow {
  id: string;
  fromDate: string; // "YYYY-MM-DD"
  toDate: string;   // "YYYY-MM-DD"
  reason: string;
  appliesToTypes?: LeaveTypeCode[]; // undefined = applies to every type
}

export interface LeaveTypeFull {
  id: string;
  code: LeaveTypeCode;
  label: string;
  shortLabel: string;
  color: string;
  isActive: boolean;
  sortOrder: number;
  rules: LeaveTypeRules;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ─── Employee Leave Profile ───────────────────────────────────────────────────
// doc path: colleges/{collegeId}/employeeLeaveProfiles/{uid}
// Auto-created on first balance/profile lookup from FacultyMember defaults
// (see /api/leave/profile) - HOD/Principal can override via the profile edit page.

export interface EmployeeLeaveProfile {
  id: string; // == uid
  collegeId: string;
  uid: string;
  staffCategory: StaffCategory; // the category this person converts INTO once past new-joining
  isTeachingStaff: boolean;
  dateOfJoining: Timestamp;
  department?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Leave Balance ─────────────────────────────────────────────────────────────
// doc path: colleges/{collegeId}/leaveBalances/{uid}_{leaveTypeCode}_{year}
// Never created for OD (unlimited - no balance doc).

export interface LeaveBalance {
  id: string;
  collegeId: string;
  uid: string;
  leaveTypeCode: LeaveTypeCode;
  year: number;
  entitled: number;
  used: number;
  pending: number;
  // Earned Leave only - the previous year's unused EL already folded into
  // `entitled` above (see initBalancesForYear's carry-forward step), kept
  // separately so the EL history view can show the "6 base + 3 carried" split
  // rather than just the combined total.
  carriedForward?: number;
  updatedAt: Timestamp;
}

// ─── Leave Request ─────────────────────────────────────────────────────────────
// doc path: colleges/{collegeId}/leaveRequests/{id}
//
// A PANEL_MEMBER's request always starts at PENDING_HOD. From there:
//  - Standard types (CL/SL/SCL/EL/OD): the HOD's decision is final - APPROVE
//    commits the balance and closes the request; REJECT releases it. Never
//    reaches PENDING_PRINCIPAL. Insufficient balance never blocks approval -
//    days beyond what's remaining are accepted and recorded as LeaveRequest.lopDays
//    (Loss of Pay) instead of being committed to the balance.
//  - "Other" requests (isOtherRequest): the HOD can REJECT outright, or tag
//    isPaidLeave and forward to PENDING_PRINCIPAL, where the Principal/VP
//    gives the final APPROVE/REJECT (balance-exempt either way).
// Non-PANEL_MEMBER submitters (HOD/Vice Principal/etc.'s own leave) skip the
// HOD stage entirely and start at PENDING_PRINCIPAL, unchanged from before -
// approvable by the Principal (a Vice Principal can't approve their own, see
// applications/[id]/route.ts). A PRINCIPAL's own leave instead starts at
// PENDING_MANAGEMENT, decided by the global MANAGEMENT role (see
// api/management/leave-approvals) since there's no one above the Principal
// within the college itself.

export type LeaveRequestStatus =
  // Sits here, before PENDING_HOD/PRINCIPAL/MANAGEMENT, whenever the request
  // has any AdjustmentRequest (below) still unaccepted - the approver never
  // even sees it until every named substitute/handover person has accepted.
  // Skipped entirely (request starts straight at its normal first stage) when
  // there's nothing to accept - see applications/route.ts POST.
  | "PENDING_ACCEPTANCE"
  | "PENDING_HOD"
  | "PENDING_PRINCIPAL"
  // Split out from PENDING_PRINCIPAL so a request can be routed specifically
  // to the Vice Principal instead of the shared Principal/VP queue (see
  // Settings > Leave Approval Routing, lib/leave/approvalRouting.ts). The
  // Principal can still decide a PENDING_VICE_PRINCIPAL request (senior
  // override), but a Vice Principal can NOT decide a PENDING_PRINCIPAL one -
  // once routed to Principal specifically, it's the Principal's alone.
  | "PENDING_VICE_PRINCIPAL"
  | "PENDING_MANAGEMENT"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "REVOKED"
  // Nobody decided it before the leave's first day had passed (lib/leave/expiry.ts). It never reached APPROVED, so no
  // balance, attendance or cover was ever committed; it leaves every approval queue and shows in History as Expired.
  | "EXPIRED";

export const LEAVE_REQUEST_STATUS_LABELS: Record<LeaveRequestStatus, string> = {
  PENDING_ACCEPTANCE: "Awaiting Acceptance",
  PENDING_HOD: "Pending HOD",
  PENDING_PRINCIPAL: "Pending Principal",
  PENDING_VICE_PRINCIPAL: "Pending Vice Principal",
  PENDING_MANAGEMENT: "Pending Management",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  REVOKED: "Revoked",
  EXPIRED: "Expired",
};

// ─── On Duty proof ───────────────────────────────────────────────────────────
// An approved On Duty request is only PAID if the requester uploads proof of
// the duty (certificate/letter/order) once the OD period ends and their
// approver verifies it. Days left unproven past the grace window count as Loss
// of Pay - the whole rule lives in src/lib/leave/odProof.ts, nowhere else.
//
// A FOURTH state is the ABSENCE of this field: proof was never submitted. It's
// deliberately not a member here, so an OD that predates this feature (or one
// whose proof window hasn't opened yet) is simply undefined and matches no
// Firestore `==` query.
export type ODProofStatus = "PENDING_VERIFICATION" | "VERIFIED" | "REJECTED";

export const OD_PROOF_STATUS_LABELS: Record<ODProofStatus, string> = {
  PENDING_VERIFICATION: "Proof awaiting verification",
  VERIFIED: "Proof verified",
  REJECTED: "Proof rejected",
};

// ─── Post-leave certificate (SL, optional; SCL, chased) ─────────────────────
// Unlike OD proof, nothing here ever affects pay, balance, or approval status
// - a requester may attach a certificate once an APPROVED SL or SCL period
// ends, and their approver may verify or reject it. For SL this is purely
// optional; for SCL an approver's queue chases an unresolved one (see the
// scl-missing-certificate scope in applications/route.ts), but even then it
// never blocks anything or affects pay. See src/lib/leave/leaveCertificate.ts.
// Because there's no pay consequence, this is gated purely on `leaveTypeCode`
// at read time (no `odProofRequired`-style approval-time stamp needed to
// grandfather old requests - there's nothing to grandfather away from).
export type LeaveCertificateStatus = "PENDING_VERIFICATION" | "VERIFIED" | "REJECTED";

// The Principal/Vice Principal must pick one of these when approving an
// isOtherRequest at PENDING_PRINCIPAL - a further breakdown of "Other" for
// the Principal's own record-keeping. Deliberately NOT a field on
// LeaveRequest itself - it's kept in a separate collection
// (colleges/{collegeId}/otherLeaveCategories/{requestId}, see
// src/lib/leave/otherCategories.ts) that only the Principal-only
// staff-leave-history surface ever reads, so it never appears in the
// requester's own leave history, the HOD's queue/history, or the general
// approval queue - see api/leave/other-categories/route.ts.
export type OtherLeaveCategory = "MATERNITY" | "FAMILY_PLANNING" | "QUARANTINE" | "EXTRAORDINARY" | "COMPENSATORY" | "LEAVE_NOT_DUE" | "SABBATICAL";

export const OTHER_LEAVE_CATEGORY_LABELS: Record<OtherLeaveCategory, string> = {
  MATERNITY: "Maternity",
  FAMILY_PLANNING: "Family Planning",
  QUARANTINE: "Quarantine",
  EXTRAORDINARY: "Extraordinary",
  COMPENSATORY: "Compensatory",
  LEAVE_NOT_DUE: "Leave Not Due",
  SABBATICAL: "Sabbatical Leave",
};

export const OTHER_LEAVE_CATEGORY_ORDER: OtherLeaveCategory[] = [
  "MATERNITY", "FAMILY_PLANNING", "QUARANTINE", "EXTRAORDINARY", "COMPENSATORY", "LEAVE_NOT_DUE", "SABBATICAL",
];

// One- or two-line summary of each category's rule, shown under the picker
// once the Principal selects one (LeaveApprovalQueue) so the sanctioning
// limits are visible at the moment of the decision rather than looked up.
//
// Condensed from the college's own written leave policy. Informational only -
// nothing here is enforced, since these are all "Other" requests whose days
// are never balance-tracked; the durations are what the Principal is
// sanctioning against by hand.
export const OTHER_LEAVE_CATEGORY_DESCRIPTIONS: Record<OtherLeaveCategory, string> = {
  MATERNITY:
    "Married women employees with at least 1 year of regular service — 90 days on full pay.",
  FAMILY_PLANNING:
    "For Family Planning Operations — 6 days for male and 14 days for female employees.",
  QUARANTINE:
    "Ordered absence due to an infectious disease — maximum 21 days, medical certificate required.",
  EXTRAORDINARY:
    "Leave without pay when no other leave applies — 3 months, 6 months with a medical certificate (1 year service), 2 years for higher studies (3 years service). Needs Management approval.",
  COMPENSATORY:
    "5 days per year as compensatory leave for working on holidays with prior approval. Must be used in the same year and cannot be carried forward. Not applicable to paid duties like exams or EAMCET.",
  LEAVE_NOT_DUE:
    "Leave granted in advance, against leave not yet earned, when no other leave is available. Sanctioned case by case.",
  SABBATICAL:
    "A long leave for research, higher study or academic work. Sanctioned case by case.",
};

// The HOD (or Principal / VP) enables one "Other" leave type for one person, without dates; only then can that
// person pick it, choosing the dates themselves, on Apply Leave (lib/leave/otherGrants.ts; per college switch). One grant serves one live request.
export interface OtherLeaveGrant {
  id: string;
  collegeId: string;
  /** The person's login uid. */
  uid: string;
  name: string;
  department?: string;
  category: OtherLeaveCategory;
  note?: string;
  status: "OPEN" | "WITHDRAWN";
  enabledBy: string;
  enabledByName: string;
  enabledByRole: string;
  createdAt: string;
}

// Long leave (over 15 days): the HOD names who takes each of the person's teaching assignments, the Timetable
// Incharge of that course and year applies it, and it is handed back afterwards (lib/leave/longLeaveReplacement.ts).
export type LongLeaveReplacementStatus = "PLANNED" | "APPLIED" | "HANDED_BACK" | "CANCELLED";

export interface LongLeaveReplacement {
  id: string;
  collegeId: string;
  requestId: string;
  assignmentId: string;
  fromFacultyId: string;
  fromFacultyName: string;
  toFacultyId: string;
  toFacultyName: string;
  courseId: string;
  year: number;
  sectionId: string;
  sectionName?: string;
  subjectName?: string;
  department?: string;
  /** The leave's own dates, "YYYY-MM-DD". */
  fromDate: string;
  toDate: string;
  status: LongLeaveReplacementStatus;
  plannedBy: string;
  plannedByName: string;
  plannedAt: string;
  appliedByName?: string;
  appliedAt?: string;
  handedBackByName?: string;
  handedBackAt?: string;
}

export interface LeaveActionRecord {
  action: "APPROVED" | "REJECTED";
  by: string;
  byName: string;
  at: Timestamp;
  remarks?: string;
  // Set by the HOD when acting on an isOtherRequest - the leave type it's
  // actually sanctioned against (defaults leaveTypeCode on approval).
  assignedLeaveTypeCode?: LeaveTypeCode;
  // Set by the HOD when forwarding an isOtherRequest to the Principal - not
  // balance-tracked, just a record of how the HOD classified it.
  isPaidLeave?: boolean;
  /** Decided by the Functional Unit head (a request with `unitRoute`), not the HOD. */
  byUnitHead?: { unitId: string; unitName: string };
}

// ─── Period Substitution ───────────────────────────────────────────────────
// Links a leave request to who covers a specific teaching period while the
// requester is out - one entry per (date, TimetableSlot) the requester would
// otherwise have taught. For every type except Summer Vacation ("Other"
// included), the requester must name a substitute for every affected period
// at submission time (assignedBy: "APPLICANT") - see /api/leave/period-coverage
// and applications/route.ts POST. The HOD may adjust them (assignedBy: "HOD")
// before deciding - see applications/[id]/route.ts PATCH (an "Other" request
// made before this rule may have none; the HOD assigns them). Either way, substitutes
// are only notified once the request reaches a final APPROVED status (see
// notifySubstitutes in lib/leave/periodCoverage.ts) - never on a tentative
// pick or a forward that might still be rejected.
export interface PeriodSubstitution {
  date: string; // "YYYY-MM-DD" - the specific calendar date within the leave range
  day: DayOfWeek;
  periodNumber: number;
  timetableSlotId: string;
  sectionId: string;
  sectionName?: string;
  courseId?: string;
  subjectId: string;
  subjectName: string;
  // This period's clock time, carried over from the RequiredPeriod it was
  // resolved from (see lib/leave/periodCoverage.ts) - display-only, absent
  // for a course-year with no CourseYearTiming configured.
  startTime?: string;
  endTime?: string;
  substituteFacultyId: string;   // FacultyMember doc id, not the login uid
  substituteFacultyName: string;
  // "MANAGER": set directly by a Principal/VP/HOD/College Office through the
  // Adjustments module (see StaffAdjustment below) - no leave request involved.
  assignedBy: "APPLICANT" | "HOD" | "MANAGER";
  // Set when the period was handed to the person on leave through Work Adjustments (an ACCEPTED class adjustment):
  // the giver (facultyMembers id + name) is told who covers it. Absent on an ordinary timetable period.
  takenFrom?: { facultyId: string; facultyName: string };
  // The substitute already takes this class with the person on leave (two faculty, same students): not asked to
  // accept, and it does not stop them applying for their own leave.
  coFaculty?: boolean;
}

// ─── Leave approval routing ───────────────────────────────────────────────
// Which approval tier a requester's leave request lands on first - configured
// per requester role in the college's Settings (see LeaveApprovalRoutingCard
// and lib/leave/approvalRouting.ts). The four tiers map 1:1 onto the existing
// PENDING_HOD / PENDING_PRINCIPAL / PENDING_VICE_PRINCIPAL / PENDING_MANAGEMENT
// statuses, so every downstream approval path is unchanged. PRINCIPAL and
// VICE_PRINCIPAL are deliberately separate stages, not one shared "Principal
// / Vice Principal" option - see PENDING_VICE_PRINCIPAL's own comment above.
export type LeaveApproverStage = "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "MANAGEMENT";

export const LEAVE_APPROVER_STAGE_LABELS: Record<LeaveApproverStage, string> = {
  HOD: "Head of Department",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  MANAGEMENT: "Management",
};

// ─── Staff Adjustment (manager-assigned cover) ────────────────────────────
// doc path: colleges/{collegeId}/staffAdjustments/{id}
// A Principal/VP/HOD/College Office member covers for someone below them who
// has other work on a date or date range (no leave request involved): either
// naming who takes over that person's timetabled periods (periodSubstitutions)
// and/or a person covering their other duties (coverUid). Effective
// immediately - it's a direct instruction from the manager, so there is no
// accept/decline step - and the timetable overlay reads it the same way it
// reads an approved leave's substitutions (see getActiveSubstitutionsForDates).
export type StaffAdjustmentStatus = "ACTIVE" | "CANCELLED";

export interface StaffAdjustment {
  id: string;
  collegeId: string;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
  subjectUid: string;
  subjectName: string;
  subjectRole: string;
  department?: string;
  fromDate: string; // "YYYY-MM-DD"
  toDate: string;   // "YYYY-MM-DD"
  reason: string;
  periodSubstitutions?: PeriodSubstitution[];
  coverUid?: string;
  coverName?: string;
  status: StaffAdjustmentStatus;
  createdAt: Timestamp;
  cancelledAt?: Timestamp;
  cancelledByName?: string;
}

// ─── Adjustment Requests (substitute / handover consent) ──────────────────
// Before this existed, a requester's/HOD's substitute picks (PeriodSubstitution
// above) and any handover pick (LeaveRequest.handoverToUid below) took effect
// directly - the named person was just notified once the leave was already
// APPROVED (see notifySubstitutes in periodCoverage.ts), never asked first.
// Now each named person must explicitly accept before the request can even
// reach the HOD/Principal/Management approver - see PENDING_ACCEPTANCE above,
// buildAdjustmentRequests in lib/leave/adjustmentRequests.ts (submission time),
// and /api/leave/applications/[id]/adjustment-response (their accept/decline).
// One entry per DISTINCT assignee, not per period - a substitute covering
// several of the requester's periods within one leave still gets a single
// combined notification, not one per period. Within that one entry, though,
// a SUBSTITUTE assignee can accept some periods and decline others (see
// `periods` below) rather than an all-or-nothing bundle - e.g. free for 4 of
// the 5 classes they were asked to cover, just not the 5th.
export type AdjustmentKind = "SUBSTITUTE" | "HANDOVER";
export type AdjustmentResponseStatus = "PENDING" | "ACCEPTED" | "DECLINED";

export interface AdjustmentPeriodStatus {
  date: string;
  timetableSlotId: string;
  status: AdjustmentResponseStatus;
}

export interface AdjustmentRequest {
  kind: AdjustmentKind;
  assigneeUid: string;
  assigneeName: string;
  /** The College Admin answered this on the assignee's behalf (a stalled leave) - their login uid. */
  respondedOnBehalfBy?: string;
  // SUBSTITUTE only - the FacultyMember doc id this entry's assigneeUid
  // resolved from, so a decline can be traced back to which
  // PeriodSubstitution entries (keyed by substituteFacultyId, not uid) need
  // reassigning - see the REVISE_ADJUSTMENT action in applications/[id]/route.ts.
  assigneeFacultyId?: string;
  // SUBSTITUTE only - one row per period this assignee was asked to cover,
  // each independently PENDING/ACCEPTED/DECLINED (see
  // /api/leave/applications/[id]/adjustment-response's PARTIAL response).
  // Undefined for HANDOVER - there's nothing to split, see `status` below.
  periods?: AdjustmentPeriodStatus[];
  // The single source of truth for HANDOVER. For SUBSTITUTE it's DERIVED
  // from `periods` and kept in sync on every response: PENDING while any
  // period is still PENDING, ACCEPTED once every period is ACCEPTED,
  // DECLINED once every period is settled but at least one is DECLINED
  // (still blocks the request at PENDING_ACCEPTANCE until the requester
  // reassigns just those - see allAdjustmentsAccepted in
  // lib/leave/adjustmentRequests.ts).
  status: AdjustmentResponseStatus;
  respondedAt?: Timestamp;
  declineReason?: string;
}

/** The post a request was sent to (lib/leave/postRouting.ts); its holder is read live from the role seat. */
export interface ApproverPost { seatId: string; title: string }

/** Who a request goes to once its forwarder has passed it on. No approverPost = the post was vacant, the Principal decides. */
export interface LeaveForwardTarget { stage: "PRINCIPAL" | "VICE_PRINCIPAL"; title: string; approverPost?: ApproverPost }

export interface LeaveForwardRecord { by: string; byName: string; at: Timestamp; remarks?: string }

export interface LeaveRequest {
  id: string;
  /** Sent to a post: only its holder decides it. Stored with PENDING_PRINCIPAL / PENDING_VICE_PRINCIPAL. */
  approverPost?: ApproverPost;
  /** Set while the request is with its forwarder: status / approverPost name the forwarder, this names the approver. */
  forwardTo?: LeaveForwardTarget;
  /** Set once forwarded. Never `hodAction`: that means the HOD decided it. */
  forwardAction?: LeaveForwardRecord;
  /** The post title when the college's rules approve this person's leave on submission. */
  autoApproval?: string;
  /** Approval queue only, never stored: waiting on a post the viewer does not hold. */
  postLocked?: boolean;
  /** A Functional Unit member's request: at PENDING_HOD it is the unit head's to decide (the HOD only views it). */
  unitRoute?: import("./functionalUnit").UnitRoute;
  collegeId: string;
  uid: string;
  employeeName: string;
  department?: string;
  // Undefined only while isOtherRequest is true and no one has assigned the
  // real type yet.
  leaveTypeCode?: LeaveTypeCode;
  isOtherRequest?: boolean;
  /** The OtherLeaveGrant this "Other" request was applied under (its category is kept in otherLeaveCategories). */
  otherGrantId?: string;
  /** A grant request spanning more than 15 calendar days: classes move by replacement, not per-period substitutes. */
  isLongLeave?: boolean;
  fromDate: Timestamp;
  toDate: Timestamp;
  totalDays: number;
  isHalfDay?: boolean;
  // Which half of the day - only meaningful when isHalfDay is true. Purely
  // informational (doesn't affect countWorkingDays' flat 0.5, see
  // dayCounter.ts) but required by the client whenever isHalfDay is set, so
  // the approver knows which half without asking.
  halfDaySession?: "FN" | "AN";
  // A range with a half day at an end (1.5, 2.5 ... days - lib/leave/leaveDayParts.ts): "AN" = the leave starts in
  // the afternoon of fromDate (the forenoon is worked), "FN" = it ends at the forenoon of toDate (the afternoon is
  // worked). Only on a range (fromDate < toDate) and only for a leave type that allows half days; absent = whole days.
  firstDayHalf?: "AN";
  lastDayHalf?: "FN";
  reason: string;
  // Resolved at submission time from the matching LeaveReasonOption (see
  // Settings > Leave Policy) - absent means the default, HOD. Never
  // re-resolved later even if the reason's own routing config changes
  // afterward, so a request's proof destination stays stable once filed.
  proofRoutedTo?: LeaveProofRouteTarget;
  status: LeaveRequestStatus;
  // Set by the HOD when forwarding an isOtherRequest to the Principal - Other
  // requests are never balance-tracked, this is purely informational.
  isPaidLeave?: boolean;
  // Set at approval time for a standard type (CL/SL/SCL/EL) whose totalDays
  // exceeded the remaining balance - the excess is never blocked, it's
  // accepted and tracked here as Loss of Pay days instead (no balance touch
  // for these days). Undefined/0 when the whole request fit within balance.
  lopDays?: number;
  // Set when this request was submitted via the "Extend Leave" action on an
  // already-approved, currently-ongoing Sick Leave (still sick past the
  // originally approved return date) - id of that original request. Sick
  // Leave only - see LeaveProfileView.tsx / applications/route.ts POST. It's
  // a brand-new request in every other respect (own id, own approval chain -
  // same HOD/Principal/Management routing as any other request by this
  // person - own balance/LOP handling), this is purely informational so the
  // approver has context and the requester's history shows the link.
  extendsRequestId?: string;
  // System-generated: set on the auto-created, auto-APPROVED CL request a
  // late check-in penalty creates (see lib/leave/lateAttendancePenalty.ts) -
  // every 3rd late check-in in a calendar year deducts 0.5 Casual Leave.
  // Distinguishes it from a real request so it can't be cancelled (see
  // applications/[id]/route.ts's CANCEL branch and isCancellable() in
  // LeaveProfileView.tsx) - cancelling it would hand the days back for
  // nothing the requester did.
  isLateAttendancePenalty?: boolean;
  // Which of the requester's own teaching periods are covered while they're
  // out, and by whom - see PeriodSubstitution above. Undefined/empty for a
  // non-teaching requester, a leave range with no affected periods, or an
  // "Other" request the HOD chose not to adjust.
  periodSubstitutions?: PeriodSubstitution[];
  // A HOD/Principal-proposed CHANGE to one or more periods above - e.g.
  // overriding a pick while approving, or revisiting an already-APPROVED
  // leave after the timetable added a new period (see PROPOSE_COVERAGE in
  // applications/[id]/route.ts). Holds only the proposed subset, not a full
  // copy of periodSubstitutions. Each entry here has a matching PENDING
  // AdjustmentRequest (below) - once that new person accepts, the entry
  // moves from here into periodSubstitutions for real (see
  // /api/leave/applications/[id]/adjustment-response); if declined, it's
  // dropped here and the HOD/Principal must propose someone else. A standard
  // request's APPROVE (and an "Other" request's HOD forward) is blocked
  // while anything remains here - see PENDING_HOD's stage guard.
  pendingPeriodSubstitutions?: PeriodSubstitution[];
  // Optional, for EVERY requester (teaching or not) - a same-department
  // colleague named as the point of contact for whatever else the requester
  // handles day-to-day, separate from and in addition to period substitutes
  // (e.g. an HOD handing over admin duties, a College Office staffer handing
  // over their desk). Never required - a requester with nothing else to hand
  // over simply leaves this unset. Also tracked as its own AdjustmentRequest
  // (kind "HANDOVER") when set - see adjustmentRequests below.
  handoverToUid?: string;
  handoverToName?: string;
  handoverNote?: string;
  // Role handover (see lib/leave/roleDelegation.ts): for a requester who holds
  // seat roles, the person who acts in those seats while this leave is
  // APPROVED and in progress. Dates are the leave's YYYY-MM-DD range (IST).
  roleHandoverToUid?: string;
  roleHandoverToName?: string;
  roleHandoverRoles?: string[];
  roleHandoverDepartments?: string[];
  roleHandoverFrom?: string;
  roleHandoverTo?: string;
  // Every named substitute/handover person's accept/decline state - see
  // AdjustmentRequest above. Undefined/empty when there was nothing to name
  // (a non-teaching leave with no handover picked) or the request predates
  // this feature.
  adjustmentRequests?: AdjustmentRequest[];
  // The status this request moves to once every adjustmentRequests entry is
  // ACCEPTED (PENDING_HOD / PENDING_PRINCIPAL / PENDING_MANAGEMENT, whichever
  // applications/route.ts POST's own routing rule picked at submission time).
  // Stashed here because that routing depends on the REQUESTER's role/dept,
  // which the accept/decline endpoint - run under the ASSIGNEE's session -
  // has no other way to recompute. Undefined whenever adjustmentRequests is
  // empty (status was never held at PENDING_ACCEPTANCE to begin with).
  postAcceptanceStatus?: LeaveRequestStatus;
  /** Set when the routing names several approvers (any one decides); `status` carries the first of them. */
  approverStages?: LeaveApproverStage[];
  // Required from the requester whenever they cancel (see
  // applications/[id]/route.ts PATCH's CANCEL branch) - shown alongside the
  // cancelled request wherever the approver above them (HOD/Principal/VP/
  // Management) views this person's leave history, e.g. LeaveHistoryRow.
  cancelReason?: string;
  // Populated when an HOD / Principal / Vice Principal revokes an approved
  // leave request via PATCH action "REVOKE".
  revokedByUid?: string;
  revokedByName?: string;
  revokedByRole?: string;
  revokedAt?: Timestamp;
  revokeReason?: string;
  // ─── On Duty details (OD only) ──────────────────────────────────────────
  // Required at submission for leaveTypeCode "OD" (see applications/route.ts
  // POST) - where the duty is and who an approver can verify it with, shown
  // alongside `reason` wherever an approver reviews the request (e.g.
  // LeaveApprovalQueue). Distinct from handoverToUid/handoverToName below,
  // which is an internal colleague covering other responsibilities, not a
  // contact at the place being visited.
  placeOfVisit?: string;
  pointOfContact?: string;
  // ─── On Duty proof (OD only - see ODProofStatus above) ──────────────────
  // Stamped true at APPROVAL time for an OD request, in both approval paths
  // (the HOD branch in applications/[id]/route.ts and the shared
  // decideFinalStageLeave). This flag - not a `leaveTypeCode === "OD"` test
  // at read time - is what opts a request into the proof regime, so every OD
  // approved BEFORE this feature shipped stays paid forever, with no backfill
  // script and no date cutoff to maintain. Never set on any other type: SH
  // (Summer Vacation) is also `rules.unlimited`, so anything keying on that
  // flag instead of the literal "OD" would wrongly sweep it in.
  odProofRequired?: boolean;
  // The uploaded certificate/letter (PDF or image). Written only by the
  // requester via SUBMIT_OD_PROOF, and only ever a URL this app's own
  // /api/upload/leave-proof produced - validated server-side against the
  // storage path prefix, the same check profilePhotoUrl gets.
  odProofUrl?: string;
  odProofUploadedAt?: Timestamp;
  // How many times proof has been submitted (1 on the first, +1 per re-upload
  // after a rejection). Its only job is to vary the notification dedupeKey:
  // emitWorkflowNotification is idempotent on that key, so without an attempt
  // number a re-upload would be silently swallowed and the approver would
  // never be told to look again.
  odProofSubmissionCount?: number;
  odProofStatus?: ODProofStatus;
  // Whoever verified/rejected - always the tier that approved the request
  // itself (HOD for a departmental request, Principal/VP for an HOD's own,
  // Management for a Principal's own), and never the requester.
  odProofReviewedBy?: string;
  odProofReviewedByName?: string;
  odProofReviewedAt?: Timestamp;
  // Required on rejection - shown to the requester on the re-upload page so
  // they know what to fix, same contract as cancelReason above.
  odProofRejectionReason?: string;
  // ─── Post-leave certificate (SL or SCL - see LeaveCertificateStatus above) ───
  // Same shape as the OD proof fields above, minus anything pay-related:
  // written only by the requester via SUBMIT_CERTIFICATE, and only ever a
  // URL this app's own /api/upload/leave-proof produced.
  certificateUrl?: string;
  certificateUploadedAt?: Timestamp;
  // Same "vary the dedupe key" purpose as odProofSubmissionCount above.
  certificateSubmissionCount?: number;
  certificateStatus?: LeaveCertificateStatus;
  certificateReviewedBy?: string;
  certificateReviewedByName?: string;
  certificateReviewedAt?: Timestamp;
  certificateRejectionReason?: string;
  // ─── SCL apply-time proof ──────────────────────────────────────────────
  // Mandatory for SCL only, attached at submission (not post-leave - that's
  // the certificate* group above). Written once, at creation, via
  // /api/upload/leave-apply-proof - a separate uid-keyed upload route since no
  // LeaveRequest document exists yet to validate an upload against. Visible to
  // the approver immediately alongside the pending request, never reviewed
  // through the verify/reject flow the way the post-leave certificate is.
  applyProofUrl?: string;
  hodAction?: LeaveActionRecord;
  principalAction?: LeaveActionRecord;
  // Set when a PRINCIPAL's own leave (PENDING_MANAGEMENT) is decided - see
  // api/management/leave-approvals/[id]/route.ts.
  managementAction?: LeaveActionRecord;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // Not stored on the document - computed from the requester's leave profile
  // at read time and attached only by the approvals-queue endpoint, for the
  // New Joining / Vacation / Non-Vacation tab split.
  category?: EffectiveLeaveCategory;
  // Also not stored - read from the requester's own user record by the same
  // endpoint, so the Principal's "Other" leave-category picker can hide
  // Maternity for anyone who isn't female. Undefined when the requester has
  // no gender recorded, which the picker treats as "don't offer Maternity".
  requesterGender?: "Male" | "Female" | "Other";
  // Same "not stored on the document" convention as requesterGender above -
  // whether the requester has completed at least 1 year of service as of
  // today, computed off their dateOfJoining (see lib/leave/identity.ts's
  // resolveEmployeeIdentity and lib/leave/dayCounter.ts's yearsOfService,
  // the same completed-years rule the New Joining leave category already
  // uses). The Principal's "Other" leave-category picker also requires this
  // before offering Maternity, alongside requesterGender.
  requesterHasOneYearService?: boolean;
  // The approval card's details, also attached by the approvals list only (lib/leave/approvalCard.ts).
  requesterDesignation?: string;
  requesterMobileNo?: string;
  /** Days left of the leave type asked for, pending requests (this one too) already held. Absent: not balance-tracked. */
  leaveBalance?: { remaining: number; entitled: number };
  /** Classes in the leave with nobody arranged, when the request names no substitute at all. 0 = no classwork. */
  classesNotArranged?: number;
}
