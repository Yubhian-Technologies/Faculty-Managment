// Phone / computer push notifications: which group an alert belongs to, and whether a person's settings let it
// through right now. Pure (no Firestore), shared by the sender (send.ts) and the settings screen.

export type PushGroup = "CLASSES" | "APPROVALS" | "MY_REQUESTS" | "REMINDERS" | "OTHER";

export const PUSH_GROUPS: PushGroup[] = ["CLASSES", "APPROVALS", "MY_REQUESTS", "REMINDERS", "OTHER"];

export const PUSH_GROUP_LABELS: Record<PushGroup, { label: string; help: string }> = {
  CLASSES: { label: "My Classes", help: "Substitute periods, class adjustments and swaps, classes starting soon, attendance not posted." },
  APPROVALS: { label: "Waiting for Me", help: "Leave, permission, adjustment and other requests that need your decision." },
  MY_REQUESTS: { label: "My Requests", help: "Decisions on the requests you sent: approved, rejected, returned, cancelled." },
  REMINDERS: { label: "Reminders", help: "Check-in / check-out reminders, proofs and other things due." },
  OTHER: { label: "Everything Else", help: "Every other alert from Vishnu People." },
};

/** The groups a student's alerts fall in (class changes, exam fees, their permissions and gate passes, proofs due): the only switches they see. */
export const STUDENT_PUSH_GROUPS: PushGroup[] = ["CLASSES", "MY_REQUESTS", "REMINDERS", "OTHER"];
export const pushGroupsFor = (role: string | undefined): PushGroup[] => (role === "STUDENT" ? STUDENT_PUSH_GROUPS : PUSH_GROUPS);

/** A group's switch as this person sees it: a student's My Classes is about their own class changes. */
export function pushGroupLabel(group: PushGroup, role: string | undefined): { label: string; help: string } {
  if (role === "STUDENT" && group === "CLASSES") return { label: "My Classes", help: "Another subject or teacher in a period today, told one period before it." };
  return PUSH_GROUP_LABELS[group];
}

export interface PushPrefs {
  /** Off = no push at all (the bell on the website still shows everything). Missing = on. */
  enabled?: boolean;
  /** A group set to false is not pushed. Missing = on. */
  groups?: Partial<Record<PushGroup, boolean>>;
  /** Quiet hours, IST "HH:MM". Null = none. Missing = the default below. Urgent alerts still come. */
  quiet?: { from: string; to: string } | null;
}

export const DEFAULT_QUIET = { from: "21:00", to: "07:00" } as const;

/**
 * Alerts that come even in quiet hours: a class is about to start without its teacher, or the person has to take
 * one now. Kept short on purpose - everything else waits for the morning (it is still in the bell).
 */
export const URGENT_TYPES = new Set<string>([
  "CLASS_STARTING_SOON",
  "CLASS_UNCOVERED_SOON",
  "ADJUSTMENT_NOT_ACCEPTED_SOON",
  "TEACHER_NOT_CHECKED_IN_CLASS_SOON",
]);

const has = (t: string, ...parts: string[]) => parts.some((p) => t.includes(p));
const ends = (t: string, ...parts: string[]) => parts.some((p) => t.endsWith(p));

/** The group of a notification type. Checked in this order: classes, reminders, pending, decisions, new requests. */
export function pushGroupOf(type: string): PushGroup {
  const t = (type || "").toUpperCase();
  if (URGENT_TYPES.has(t)) return "CLASSES";
  if (has(t, "SUBSTITUT", "CLASS_ADJUSTMENT", "ADJUSTMENT", "SWAP", "ATTENDANCE_NOT_POSTED", "EXTERNAL_EVENT_COVER", "CLASS_", "PERIOD_", "NOT_CHECKED_IN_CLASS")) return "CLASSES";
  if (has(t, "REMINDER", "_DUE", "OVERDUE", "NOT_CHECKED_OUT", "NOT_CHECKED_IN", "CHECK_IN_", "CHECK_OUT_")) return "REMINDERS";
  if (has(t, "PENDING")) return "APPROVALS";
  // A decision ("BUDGET_REQUEST_APPROVED") before "_REQUEST", which would otherwise read it as a new request.
  if (has(t, "APPROVED", "REJECTED", "CANCELLED", "DECIDED", "RETURNED", "REVOKED", "VERIFIED", "EXPIRED", "ISSUED", "DECLINED", "ACCEPTED", "ARRANGED", "GRANTED")) return "MY_REQUESTS";
  if (has(t, "_REQUESTED", "_REQUEST", "_APPLIED", "FORWARDED") || ends(t, "_SENT", "_SUBMITTED", "_RESUBMITTED")) return "APPROVALS";
  return "OTHER";
}

const minutesOf = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
};

/** IST minutes since midnight of an instant. */
export function istMinutes(now: Date): number {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/** Inside the quiet window (it may cross midnight, e.g. 21:00 - 07:00). An empty window (from = to) is never quiet. */
export function inQuietHours(quiet: PushPrefs["quiet"], now: Date): boolean {
  const q = quiet === undefined ? DEFAULT_QUIET : quiet;
  if (!q) return false;
  const from = minutesOf(q.from), to = minutesOf(q.to);
  if (from === null || to === null || from === to) return false;
  const m = istMinutes(now);
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/** May this alert be pushed to this person now? */
export function shouldPush(prefs: PushPrefs | undefined, type: string, now: Date): boolean {
  const p = prefs ?? {};
  if (p.enabled === false) return false;
  if (p.groups?.[pushGroupOf(type)] === false) return false;
  if (URGENT_TYPES.has(type)) return true;
  return !inQuietHours(p.quiet, now);
}

/** Settings as sent by the browser, cleaned (unknown groups dropped, times checked). Null = not valid. */
export function cleanPrefs(raw: unknown): PushPrefs | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: PushPrefs = {};
  if (typeof r.enabled === "boolean") out.enabled = r.enabled;
  if (r.groups && typeof r.groups === "object") {
    const g: Partial<Record<PushGroup, boolean>> = {};
    for (const k of PUSH_GROUPS) {
      const v = (r.groups as Record<string, unknown>)[k];
      if (typeof v === "boolean") g[k] = v;
    }
    out.groups = g;
  }
  if (r.quiet === null) out.quiet = null;
  else if (r.quiet && typeof r.quiet === "object") {
    const q = r.quiet as Record<string, unknown>;
    if (typeof q.from !== "string" || typeof q.to !== "string" || minutesOf(q.from) === null || minutesOf(q.to) === null) return null;
    out.quiet = { from: q.from.trim().padStart(5, "0"), to: q.to.trim().padStart(5, "0") };
  }
  return out;
}
