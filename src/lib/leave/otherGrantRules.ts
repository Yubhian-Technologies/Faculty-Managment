// Pure rules of HOD-enabled "Other" leave (lib/leave/otherGrants.ts is the server side). Safe for the browser.

import { OTHER_LEAVE_CATEGORY_LABELS, OTHER_LEAVE_CATEGORY_ORDER, type LeaveRequestStatus, type OtherLeaveCategory, type OtherLeaveGrant } from "@/types/leave";

/** A leave spanning more calendar days than this moves the person's classes by replacement. */
export const LONG_LEAVE_DAYS = 15;
/** The longest window a grant may cover (higher-study extraordinary leave runs to 2 years). */
export const MAX_GRANT_DAYS = 731;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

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

export type GrantState = "AVAILABLE" | "USED" | "WITHDRAWN" | "ENDED";

export function grantState(g: Pick<OtherLeaveGrant, "status" | "toDate">, used: boolean, todayISO: string): GrantState {
  if (used) return "USED";
  if (g.status === "WITHDRAWN") return "WITHDRAWN";
  return g.toDate < todayISO ? "ENDED" : "AVAILABLE";
}

/** Why a grant can't be given, or null. */
export function grantInputError(input: { category?: unknown; fromDate?: unknown; toDate?: unknown }, todayISO: string): string | null {
  if (typeof input.category !== "string" || !OTHER_LEAVE_CATEGORY_ORDER.includes(input.category as OtherLeaveCategory)) return "Select a leave type.";
  if (!isIsoDate(input.fromDate)) return "Select a From Date.";
  if (!isIsoDate(input.toDate)) return "Select a To Date.";
  if (input.toDate < input.fromDate) return "To Date must be on or after From Date.";
  if (input.toDate < todayISO) return "To Date cannot be before today.";
  if (calendarDays(input.fromDate, input.toDate) > MAX_GRANT_DAYS) return "The period cannot be longer than 2 years.";
  return null;
}

/** Why these leave dates can't be applied under the grant, or null. */
export function grantUseError(
  g: Pick<OtherLeaveGrant, "uid" | "status" | "fromDate" | "toDate" | "category">,
  use: { uid: string; fromDate: string; toDate: string; used: boolean },
  formatDay: (iso: string) => string,
): string | null {
  const label = OTHER_LEAVE_CATEGORY_LABELS[g.category];
  if (g.uid !== use.uid) return "This leave type is not enabled for you.";
  if (g.status !== "OPEN") return `${label} was withdrawn. Ask your HOD to enable it again.`;
  if (use.used) return `You have already applied for ${label}. Ask your HOD to enable it again.`;
  if (use.fromDate < g.fromDate || use.toDate > g.toDate) return `${label} is enabled from ${formatDay(g.fromDate)} to ${formatDay(g.toDate)}. Choose dates inside that period.`;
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
