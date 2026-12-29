// Pure rules of HOD-enabled "Other" leave (lib/leave/otherGrants.ts is the server side). Safe for the browser.

import { OTHER_LEAVE_CATEGORY_LABELS, OTHER_LEAVE_CATEGORY_ORDER, type LeaveRequestStatus, type OtherLeaveCategory, type OtherLeaveGrant } from "@/types/leave";

/** A leave spanning more calendar days than this moves the person's classes by replacement. */
export const LONG_LEAVE_DAYS = 15;
/** The longest leave that can be applied for under a grant (higher-study extraordinary leave runs to 2 years). */
export const MAX_GRANT_LEAVE_DAYS = 731;

/** Calendar days of the range, both ends counted. */
export function calendarDays(fromISO: string, toISO: string): number {
  return Math.round((Date.parse(`${toISO}T00:00:00Z`) - Date.parse(`${fromISO}T00:00:00Z`)) / 86_400_000) + 1;
}

export function isLongLeave(fromISO: string, toISO: string): boolean {
  return calendarDays(fromISO, toISO) > LONG_LEAVE_DAYS;
}

/** A request in one of these no longer uses up its grant. */
const DEAD: readonly string[] = ["REJECTED", "CANCELLED", "REVOKED", "EXPIRED"];

export function usesGrant(status: LeaveRequestStatus | string): boolean {
  return !DEAD.includes(status);
}

export type GrantState = "AVAILABLE" | "USED" | "WITHDRAWN";

/** A grant stays available until it is applied for or withdrawn: the person chooses the dates, not the HOD. */
export function grantState(g: Pick<OtherLeaveGrant, "status">, used: boolean): GrantState {
  if (used) return "USED";
  return g.status === "WITHDRAWN" ? "WITHDRAWN" : "AVAILABLE";
}

/** Why a grant can't be given, or null. */
export function grantInputError(input: { category?: unknown }): string | null {
  return typeof input.category === "string" && OTHER_LEAVE_CATEGORY_ORDER.includes(input.category as OtherLeaveCategory) ? null : "Select a leave type.";
}

/** Why this leave can't be applied for under the grant, or null. */
export function grantUseError(
  g: Pick<OtherLeaveGrant, "uid" | "status" | "category">,
  use: { uid: string; fromDate: string; toDate: string; used: boolean },
): string | null {
  const label = OTHER_LEAVE_CATEGORY_LABELS[g.category];
  if (g.uid !== use.uid) return "This leave type is not enabled for you.";
  if (g.status !== "OPEN") return `${label} was withdrawn. Ask your HOD to enable it again.`;
  if (use.used) return `You have already applied for ${label}. Ask your HOD to enable it again.`;
  if (calendarDays(use.fromDate, use.toDate) > MAX_GRANT_LEAVE_DAYS) return "The leave cannot be longer than 2 years.";
  return null;
}

/** Where a long-leave replacement stands, from its own status and the leave's. HIDDEN = nothing to show or do. */
export type ReplacementStage = "WAITING_APPROVAL" | "TO_APPLY" | "IN_PLACE" | "TO_HAND_BACK" | "DONE" | "HIDDEN";

export function replacementStage(
  status: "PLANNED" | "APPLIED" | "HANDED_BACK" | "CANCELLED",
  leave: { status: LeaveRequestStatus | string; toDate: string },
  todayISO: string,
): ReplacementStage {
  if (status === "CANCELLED") return "HIDDEN";
  if (status === "HANDED_BACK") return "DONE";
  const over = todayISO > leave.toDate;
  if (status === "APPLIED") return over || !usesGrant(leave.status) ? "TO_HAND_BACK" : "IN_PLACE";
  if (over || !usesGrant(leave.status)) return "HIDDEN";
  return leave.status === "APPROVED" ? "TO_APPLY" : "WAITING_APPROVAL";
}

/** A replacement can be applied from the day before the leave starts. */
export function applyOpensOn(fromISO: string): string {
  return new Date(Date.parse(`${fromISO}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
