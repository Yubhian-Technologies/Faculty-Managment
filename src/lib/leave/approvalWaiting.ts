import { dmy } from "@/lib/utils";
import { leaveDateKey } from "./leaveDayParts";
import type { LeaveRequestStatus } from "@/types/leave";

// The one wording for "your leave still needs a decision" (dashboard, leave history, notifications). A substitute
// accepting is NOT an approval, and an undecided request expires after its first day (lib/leave/expiry.ts).

const APPROVER: Partial<Record<LeaveRequestStatus, string>> = {
  PENDING_HOD: "HOD", PENDING_PRINCIPAL: "Principal", PENDING_VICE_PRINCIPAL: "Vice Principal", PENDING_MANAGEMENT: "Management",
};

/** Who has to decide a request now; null when it isn't with an approver. */
/** A Functional Unit member's request at PENDING_HOD is with their unit head (`unitRoute`), not the HOD. */
type Routed = { approverUnitName: string } | null | undefined;

export function approverOf(status: LeaveRequestStatus | undefined, unitRoute?: Routed): string | null {
  if (status === "PENDING_HOD" && unitRoute) return `Unit Head (${unitRoute.approverUnitName})`;
  return (status && APPROVER[status]) || null;
}

/** The last day it can be decided ("DD/MM/YYYY"), "" when the date is unreadable. */
export function decideByText(fromDate: unknown): string {
  const key = fromDate ? leaveDateKey(fromDate as Parameters<typeof leaveDateKey>[0]) : null;
  return key ? dmy(key) : "";
}

/** "Waiting for HOD approval - your leave is not approved yet. It expires if not decided by 18/12/2026." */
export function awaitingApprovalText(status: LeaveRequestStatus | undefined, fromDate: unknown, unitRoute?: Routed): string | null {
  const who = approverOf(status, unitRoute);
  if (!who) return null;
  const by = decideByText(fromDate);
  return `Waiting for ${who} approval - your leave is not approved yet.${by ? ` It expires if not decided by ${by}.` : ""}`;
}
