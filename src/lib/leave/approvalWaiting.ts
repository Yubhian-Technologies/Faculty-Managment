import { dmy } from "@/lib/utils";
import { lastDecisionDay } from "./expiry";
import { approverStageToStatus, waitingStages } from "./approvalRouting";
import type { LeaveApproverStage, LeaveRequestStatus } from "@/types/leave";

// The one wording for "your leave still needs a decision" (dashboard, leave history, notifications). A substitute
// accepting is NOT an approval, and an undecided request expires after its first day (lib/leave/expiry.ts).

const APPROVER: Partial<Record<LeaveRequestStatus, string>> = {
  PENDING_HOD: "HOD", PENDING_PRINCIPAL: "Principal", PENDING_VICE_PRINCIPAL: "Vice Principal", PENDING_MANAGEMENT: "Management",
};

/** Who has to decide a request now; null when it isn't with an approver. */
/** A Functional Unit member's request at PENDING_HOD is with their unit head (`unitRoute`), not the HOD. */
type Routed = { approverUnitName: string; office?: string } | null | undefined;

export function approverOf(status: LeaveRequestStatus | undefined, unitRoute?: Routed, approverStages?: LeaveApproverStage[], approverPost?: { title: string }): string | null {
  if (approverPost && (status === "PENDING_PRINCIPAL" || status === "PENDING_VICE_PRINCIPAL")) return approverPost.title;
  const own = status === "PENDING_HOD" && unitRoute ? `${unitRoute.office === "COLLEGE_OFFICE" ? "College Office" : unitRoute.office === "PERSON" ? "Leave Approver" : "Unit Head"} (${unitRoute.approverUnitName})` : (status && APPROVER[status]) || null;
  if (!own || !status || !approverStages) return own;
  // Several approvers: any one of them decides.
  const others = waitingStages({ status, approverStages }).map((s) => APPROVER[approverStageToStatus(s)]!).filter((n) => n !== APPROVER[status]);
  return [own, ...others].join(" or ");
}

/** "HOD" -> "HOD to forward it to the Principal" while a two-step request is with its forwarder. */
function waitingFor(who: string, forwardTo?: { title: string }): string {
  return forwardTo ? `${who} to forward it to the ${forwardTo.title}` : `${who} approval`;
}

/** The last day it can be decided ("DD/MM/YYYY"), "" when the date is unreadable. */
export function decideByText(fromDate: unknown, createdAt?: unknown): string {
  const key = fromDate ? lastDecisionDay({ fromDate, createdAt }) : null;
  return key ? dmy(key) : "";
}

/** "Waiting for HOD approval - your leave is not approved yet. It expires if not decided by 18/12/2026." */
export function awaitingApprovalText(status: LeaveRequestStatus | undefined, fromDate: unknown, unitRoute?: Routed, approverStages?: LeaveApproverStage[], createdAt?: unknown, approverPost?: { title: string }, forward: { forwardTo?: { title: string }; forwardAction?: { byName: string } } = {}): string | null {
  const who = approverOf(status, unitRoute, approverStages, approverPost);
  if (!who) return null;
  const by = decideByText(fromDate, createdAt);
  const done = forward.forwardAction ? `Forwarded by ${forward.forwardAction.byName}. ` : "";
  return `${done}Waiting for ${waitingFor(who, forward.forwardTo)} - your leave is not approved yet.${by ? ` It expires if not decided by ${by}.` : ""}`;
}
