// Check-out is blocked while requests are waiting for the person's own decision (per college, Super Admin).
// Pure rules; the reads that count what is waiting are in sources.ts / server.ts.
//
// Setting (colleges/{c}/settings/checkOutBlockers; missing = off, every check-out exactly as before):
//   enabled        the switch
//   types          which kinds of waiting requests block
//   allowOverride  the person may check out anyway with a reason (recorded on the day's attendance record)

export const BLOCKER_TYPES = ["STUDENT_PERMISSIONS", "GATE_PASSES", "CERTIFICATES", "EVENTS", "LEAVE", "PERMISSIONS"] as const;
export type BlockerType = (typeof BLOCKER_TYPES)[number];

export const BLOCKER_LABELS: Record<BlockerType, { label: string; hint: string }> = {
  STUDENT_PERMISSIONS: { label: "Student Permissions", hint: "Student leave, On Duty and similar requests waiting for the HOD, Principal, Vice Principal, mentor or class in-charge" },
  GATE_PASSES: { label: "Gate Passes", hint: "Day scholar gate passes waiting for the HOD, mentor or class in-charge" },
  CERTIFICATES: { label: "Certificate Approvals", hint: "Student certificate requests waiting at the person's approval step" },
  EVENTS: { label: "Event Requests", hint: "Event permissions waiting for the HOD, Principal or Vice Principal" },
  LEAVE: { label: "Faculty Leave", hint: "Faculty and staff leave waiting for the HOD, Principal or Vice Principal" },
  PERMISSIONS: { label: "Faculty Permissions", hint: "Short-duration permission requests waiting for the HOD, Principal or Vice Principal" },
};

export interface CheckOutBlockerSettings {
  enabled: boolean;
  types: BlockerType[];
  allowOverride: boolean;
}

export const BLOCKERS_OFF: CheckOutBlockerSettings = { enabled: false, types: [], allowOverride: true };

/** The saved setting, made safe: unknown types dropped, a missing document = off, the override path on unless switched off. */
export function cleanSettings(raw: unknown): CheckOutBlockerSettings {
  if (!raw || typeof raw !== "object") return BLOCKERS_OFF;
  const r = raw as { enabled?: unknown; types?: unknown; allowOverride?: unknown };
  const types = Array.isArray(r.types) ? BLOCKER_TYPES.filter((t) => (r.types as unknown[]).includes(t)) : [];
  return { enabled: r.enabled === true && types.length > 0, types, allowOverride: r.allowOverride !== false };
}

/** What a request or a person's pending list shows for one type. */
export interface BlockerItem {
  type: BlockerType;
  label: string;
  /** Requests waiting at this person's own step (at most MAX_COUNT are counted). */
  count: number;
  /** More than `count` are waiting. */
  capped: boolean;
  /** The page where they are decided. */
  href: string;
}

export const MAX_COUNT = 50;

export interface BlockerState {
  enabled: boolean;
  allowOverride: boolean;
  /** The person already chose "check out anyway" (recently, for today). */
  overridden: boolean;
  items: BlockerItem[];
  total: number;
}

export const NO_BLOCKERS: BlockerState = { enabled: false, allowOverride: false, overridden: false, items: [], total: 0 };

export const PENDING_APPROVALS_MESSAGE = "Requests are waiting for your decision. Decide them before you check out.";

/** A check-out anyway stays good for this long, so the face / phone check that follows it is not refused. */
export const OVERRIDE_WINDOW_MS = 30 * 60_000;

export function cleanOverrideReason(raw: unknown): string | null {
  const reason = typeof raw === "string" ? raw.trim() : "";
  return reason.length >= 3 && reason.length <= 300 ? reason : null;
}

/** Is the saved "check out anyway" on the day's record still good? */
export function overrideStillGood(rec: { checkOutBlockerOverride?: { atMs?: unknown } } | null | undefined, nowMs: number): boolean {
  const at = rec?.checkOutBlockerOverride?.atMs;
  return typeof at === "number" && at <= nowMs && nowMs - at <= OVERRIDE_WINDOW_MS;
}

/** The page where a person decides each kind (their own pages; the Vice Principal uses the Principal's). */
export function hrefFor(type: BlockerType, roles: readonly string[]): string {
  const hod = roles.includes("HOD");
  const principal = roles.includes("PRINCIPAL") || roles.includes("VICE_PRINCIPAL");
  switch (type) {
    case "STUDENT_PERMISSIONS": return hod ? "/hod/student-permissions" : principal ? "/principal/student-permissions" : "/panel/student-permissions";
    case "GATE_PASSES": return hod ? "/hod/gate-passes" : "/panel/gate-passes";
    case "CERTIFICATES": return hod ? "/hod/certificate-requests" : "/certificates";
    case "EVENTS": return hod ? "/hod/event-requests" : principal ? "/principal/event-requests" : "/panel/event-requests";
    case "LEAVE":
    case "PERMISSIONS": return hod ? "/hod/leave-approvals" : "/principal/leave-approvals";
  }
}

/** Builds the list the person sees from the counts the sources returned (types with nothing waiting are left out). */
export function buildItems(
  counts: readonly { type: BlockerType; count: number; capped: boolean }[], roles: readonly string[],
): BlockerItem[] {
  return counts
    .filter((c) => c.count > 0)
    .map((c) => ({ type: c.type, label: BLOCKER_LABELS[c.type].label, count: c.count, capped: c.capped, href: hrefFor(c.type, roles) }));
}

export const totalOf = (items: readonly BlockerItem[]) => items.reduce((sum, i) => sum + i.count, 0);

/** The line the attendance reports show for a day the person checked out anyway; null when they did not. */
export function checkOutOverrideNote(
  rec: { checkOutBlockerOverride?: { reason?: unknown; items?: readonly { label: string; count: number; capped?: boolean }[] } } | null | undefined,
): string | null {
  const o = rec?.checkOutBlockerOverride;
  if (!o || typeof o.reason !== "string" || !o.reason) return null;
  const waiting = (o.items ?? []).map((i) => `${i.count}${i.capped ? "+" : ""} ${i.label}`).join(", ");
  return `Checked out with requests waiting${waiting ? ` (${waiting})` : ""}: ${o.reason}`;
}

/** A day's remark plus the check-out note, joined the way the report columns already join notes. */
export const withOverrideNote = (remark: string | null | undefined, rec: Parameters<typeof checkOutOverrideNote>[0]): string | null =>
  [remark, checkOutOverrideNote(rec)].filter(Boolean).join(" | ") || null;
