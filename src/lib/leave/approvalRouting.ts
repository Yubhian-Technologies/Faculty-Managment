import { ROLE_LEVEL } from "@/types/core";
import type { UserRole } from "@/types/core";
import type { LeaveApproverStage, LeaveRequestStatus } from "@/types/leave";

/** One approver, or several - then ANY ONE of them decides. */
export type LeaveApprovalRouting = Partial<Record<UserRole, LeaveApproverStage | LeaveApproverStage[]>>;

// A request with several approvers is stored with the lowest one as its status, and all of them in `approverStages`.
const STAGE_RANK: Record<LeaveApproverStage, number> = { HOD: 0, VICE_PRINCIPAL: 1, PRINCIPAL: 2, MANAGEMENT: 3 };

/** No duplicates, lowest first (the first one is the request's status). */
function ordered(stages: readonly LeaveApproverStage[]): LeaveApproverStage[] {
  return Array.from(new Set(stages)).sort((a, b) => STAGE_RANK[a] - STAGE_RANK[b]);
}

/** A role's approvers as saved (or the default), without the "no department" fallback. */
export function configuredStages(routing: LeaveApprovalRouting | undefined, role: UserRole): LeaveApproverStage[] {
  const allowed = allowedStagesForRole(role);
  const saved = routing?.[role];
  const picked = (Array.isArray(saved) ? saved : saved ? [saved] : []).filter((s) => allowed.includes(s));
  return ordered(picked.length > 0 ? picked : [defaultApproverStage(role)]);
}

// Every role that can submit a leave request (see the requireCollegeMember
// list in api/leave/applications/route.ts POST), in the order the Settings
// card lists them. COLLEGE_ADMIN and DEPARTMENT_OFFICE are absent on purpose:
// both are normalized to PRINCIPAL / HOD before a session role is read.
export const ROUTABLE_REQUESTER_ROLES: UserRole[] = [
  "PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL",
  "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACCOUNTS", "FINANCE", "ACADEMICS", "IQAC_COORDINATOR",
  "T_AND_P", "R_AND_D", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
];

// A Principal's own leave has no one above them inside the college, so it
// always goes to Management. A Vice Principal can't be routed to the
// VICE_PRINCIPAL stage for their own leave (that would be self-approval), so
// they choose between PRINCIPAL and MANAGEMENT only. An HOD can be routed to
// either senior officer specifically, or Management. Everyone else may pick
// any tier - the HOD tier only takes effect for someone who actually has a
// department (see resolveApproverStage).
export function allowedStagesForRole(role: UserRole): LeaveApproverStage[] {
  if (role === "PRINCIPAL") return ["MANAGEMENT"];
  if (role === "VICE_PRINCIPAL") return ["PRINCIPAL", "MANAGEMENT"];
  if (role === "HOD") return ["PRINCIPAL", "VICE_PRINCIPAL", "MANAGEMENT"];
  return ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "MANAGEMENT"];
}

// What each role did before this was configurable - kept as the default so a
// college that never touches the setting sees no change.
export function defaultApproverStage(role: UserRole): LeaveApproverStage {
  if (role === "PRINCIPAL") return "MANAGEMENT";
  if (role === "PANEL_MEMBER" || role === "COLLEGE_STAFF") return "HOD";
  // Office staff and office-type roles (College Office, Accounts, Library, Exam Cell ...; not Supporting Staff) go to the
  // Vice Principal stage: that status keeps both the Vice Principal and the Principal able to decide it, so it shows
  // on both dashboards. The Vice Principal and HODs still go to the Principal.
  if (role !== "VICE_PRINCIPAL" && role !== "HOD" && ROUTABLE_REQUESTER_ROLES.includes(role)) return "VICE_PRINCIPAL";
  return "PRINCIPAL";
}

export function resolveApproverStages(
  routing: LeaveApprovalRouting | undefined,
  role: string,
  hasDepartment: boolean
): LeaveApproverStage[] {
  const stages = configuredStages(routing, role as UserRole);
  // A department's HOD can only decide a request that belongs to their
  // department (the PENDING_HOD guard in applications/[id]/route.ts), so a
  // requester with no department would sit there with nobody able to act.
  return hasDepartment ? stages : escalatePastHod(stages);
}

export function resolveApproverStage(routing: LeaveApprovalRouting | undefined, role: string, hasDepartment: boolean): LeaveApproverStage {
  return resolveApproverStages(routing, role, hasDepartment)[0];
}

/** The HOD can't (or may not) decide it: the Principal takes the HOD's place. Other approvers stay. */
export function escalatePastHod(stages: LeaveApproverStage[]): LeaveApproverStage[] {
  return stages.includes("HOD") ? ordered([...stages.filter((s) => s !== "HOD"), "PRINCIPAL"]) : stages;
}

// A leave request goes to whoever sits above the HIGHEST seat the requester
// holds, not their primary role: a faculty member who is also an HOD is routed
// as an HOD (Principal / Vice Principal decides), one who is also Vice
// Principal as a Vice Principal, and so on. Seats that aren't requester roles
// (e.g. the per-department R&D Coordinator) don't count, so a coordinator's
// leave still goes to their HOD like any faculty member's.
//
// Two held roles at the same level (HOD + Academics, both L4) would otherwise
// resolve by whichever came first in the list; the higher approver tier wins
// instead, so the result never depends on ordering.
// PRINCIPAL outranks VICE_PRINCIPAL here (a Principal can decide a
// VP-routed request, not the reverse - see PENDING_VICE_PRINCIPAL's comment
// in types/leave.ts), so someone holding roles that resolve to both wins the
// broader-visibility PRINCIPAL stage rather than the narrower VP one.
export function resolveApproverStagesForHeldRoles(
  routing: LeaveApprovalRouting | undefined,
  heldRoles: readonly string[],
  fallbackRole: string,
  hasDepartment: boolean
): LeaveApproverStage[] {
  const routable = heldRoles.filter((r) => ROUTABLE_REQUESTER_ROLES.includes(r as UserRole));
  if (routable.length === 0) return resolveApproverStages(routing, fallbackRole, hasDepartment);
  const topLevel = Math.min(...routable.map((r) => ROLE_LEVEL[r as UserRole] ?? 99));
  const top = (stages: LeaveApproverStage[]) => STAGE_RANK[stages[stages.length - 1]];
  return routable
    .filter((r) => (ROLE_LEVEL[r as UserRole] ?? 99) === topLevel)
    .map((r) => resolveApproverStages(routing, r, hasDepartment))
    .reduce((best, stages) => (top(stages) > top(best) ? stages : best));
}

export function resolveApproverStageForHeldRoles(
  routing: LeaveApprovalRouting | undefined,
  heldRoles: readonly string[],
  fallbackRole: string,
  hasDepartment: boolean
): LeaveApproverStage {
  return resolveApproverStagesForHeldRoles(routing, heldRoles, fallbackRole, hasDepartment)[0];
}

export function approverStageToStatus(stage: LeaveApproverStage): Extract<LeaveRequestStatus, "PENDING_HOD" | "PENDING_PRINCIPAL" | "PENDING_VICE_PRINCIPAL" | "PENDING_MANAGEMENT"> {
  if (stage === "HOD") return "PENDING_HOD";
  if (stage === "MANAGEMENT") return "PENDING_MANAGEMENT";
  if (stage === "VICE_PRINCIPAL") return "PENDING_VICE_PRINCIPAL";
  return "PENDING_PRINCIPAL";
}

const STATUS_STAGE: Record<string, LeaveApproverStage> = {
  PENDING_HOD: "HOD", PENDING_PRINCIPAL: "PRINCIPAL", PENDING_VICE_PRINCIPAL: "VICE_PRINCIPAL", PENDING_MANAGEMENT: "MANAGEMENT",
};

/** Everyone a request is waiting on now (empty once decided, or while substitutes are still accepting). */
export function waitingStages(r: { status: string; approverStages?: LeaveApproverStage[]; hodAction?: unknown }): LeaveApproverStage[] {
  const stage = STATUS_STAGE[r.status];
  if (!stage) return [];
  // An HOD-forwarded request is past its routing: only the status counts.
  return !r.hodAction && r.approverStages?.includes(stage) ? r.approverStages : [stage];
}

/** May this role decide it? The Principal can also act on anything routed to the Vice Principal. */
export function canDecideStage(role: string, stages: readonly LeaveApproverStage[]): boolean {
  if (role === "PRINCIPAL") return stages.includes("PRINCIPAL") || stages.includes("VICE_PRINCIPAL");
  return (stages as readonly string[]).includes(role);
}

// Validates a client-submitted routing map, dropping anything that isn't a
// known role/stage pair the role is actually allowed to use. One approver is
// stored as a plain value, several as a list.
export function sanitizeLeaveApprovalRouting(input: unknown): { ok: true; routing: LeaveApprovalRouting } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "leaveApprovalRouting must be an object" };
  const routing: LeaveApprovalRouting = {};
  for (const [role, value] of Object.entries(input as Record<string, unknown>)) {
    if (!ROUTABLE_REQUESTER_ROLES.includes(role as UserRole)) return { ok: false, error: `${role} can't have a leave routing` };
    const stages = Array.isArray(value) ? value : [value];
    if (stages.length === 0) return { ok: false, error: `Select an approver for ${role}` };
    for (const stage of stages) {
      if (stage !== "HOD" && stage !== "PRINCIPAL" && stage !== "VICE_PRINCIPAL" && stage !== "MANAGEMENT") return { ok: false, error: `Invalid approver for ${role}` };
      if (!allowedStagesForRole(role as UserRole).includes(stage)) return { ok: false, error: `${role} can't be routed to ${stage}` };
    }
    const unique = ordered(stages as LeaveApproverStage[]);
    routing[role as UserRole] = unique.length === 1 ? unique[0] : unique;
  }
  return { ok: true, routing };
}
