import { z } from "zod";
import { istDateFromParts } from "@/lib/attendance/istTime";
import { joinStage, stageOptions } from "@/lib/approvals/stages";
import type { StageId } from "@/lib/approvals";
import { dmy } from "@/lib/utils";
import type { DateWindow } from "./calendarWindow";
import { findCategory, PERMISSION_GROUPS } from "./categories";
import { REQUESTER_ROLE_LABELS } from "./roles";
import { DEFAULT_LIMITS, DEFAULT_PROOF_DUE, PERMISSION_STAGE_LABELS, type PermissionLimits, type PermissionStage, type ProofDueRule } from "./types";

// Pure rules for a permission request: input shape, limits, notice, the
// approval chain, and which days it covers. No I/O - the service feeds these
// with data it loaded, so every rule is unit-tested in isolation.

const isRealDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
export const dateKey = z.string().refine(isRealDate, "Use a valid date (YYYY-MM-DD)");
export const short = (max: number) => z.string().trim().min(1).max(max);
const httpsUrl = z.string().trim().max(2000).refine((u) => { try { return new URL(u).protocol === "https:"; } catch { return false; } }, "Proof must be an https link");

export const periodChoice = z.union([z.literal("ALL"), z.array(z.number().int().min(1).max(12)).min(1).max(12)])
  .transform((p) => (p === "ALL" ? p : Array.from(new Set(p)).sort((a, b) => a - b)));

export const eventLocationSchema = z.enum(["INTERNAL", "EXTERNAL"], { message: "Select the event location." });

export const permissionInputSchema = z.object({
  categoryId: short(80),
  eventLocation: eventLocationSchema,
  guideUid: z.string().trim().max(128).optional().transform((v) => v || undefined),
  otherCategory: z.string().trim().max(120).optional().transform((v) => v || undefined),
  title: short(120),
  description: short(2000),
  venue: z.string().trim().max(200).optional().transform((v) => v || undefined),
  fromDate: dateKey,
  toDate: dateKey,
  periods: z.union([z.literal("ALL"), z.array(z.number().int().min(1).max(12)).min(1).max(12)])
    .transform((p) => (p === "ALL" ? p : Array.from(new Set(p)).sort((a, b) => a - b))),
  periodsByDate: z.record(dateKey, periodChoice).optional(),
  proof: z.array(z.object({ url: httpsUrl, name: short(200) })).max(5).default([]),
}).refine((v) => v.toDate >= v.fromDate, { message: "The end date can't be before the start date", path: ["toDate"] });

export const facultyPermissionInputSchema = z.object({ studentIds: z.array(short(80)).min(1).max(500) }).and(permissionInputSchema);

export type PermissionInput = z.infer<typeof permissionInputSchema>;

const utcMs = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Every calendar date from `from` to `to`, inclusive (both YYYY-MM-DD). Capped so a bad range can't run away. */
export function enumerateDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = utcMs(from); t <= utcMs(to) && out.length < 400; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const spanDays = (from: string, to: string) => enumerateDates(from, to).length;

/** `key` (YYYY-MM-DD) moved by `days` calendar days. */
export const shiftDate = (key: string, days: number) => new Date(utcMs(key) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * True when another PENDING request that was raised first already covers one of the same students on one of the same days.
 * Two submissions racing past the "already covered?" check can both be saved; each then runs this against the other, and
 * because "first" is a strict order (createdAt, then id) exactly one of them backs off.
 */
export function hasEarlierPendingOverlap(
  own: { id: string; createdAt: string; coverageDates: readonly string[]; studentIds: readonly string[]; periods?: "ALL" | readonly number[]; periodsByDate?: Record<string, "ALL" | readonly number[]> },
  others: readonly { id: string; status: string; createdAt: string; payload: { coverageDates: readonly string[]; students: readonly { id: string }[]; periods?: "ALL" | readonly number[]; periodsByDate?: Record<string, "ALL" | readonly number[]> } }[]
): boolean {
  const students = new Set(own.studentIds);
  const mine = { periods: own.periods ?? "ALL", periodsByDate: own.periodsByDate };
  return others.some((r) =>
    r.id !== own.id && r.status === "PENDING"
    && (r.createdAt < own.createdAt || (r.createdAt === own.createdAt && r.id < own.id))
    && r.payload.students.some((s) => students.has(s.id))
    && r.payload.coverageDates.some((d) => own.coverageDates.includes(d)
      && periodsOverlap(periodsOn(mine, d), periodsOn({ periods: r.payload.periods ?? "ALL", periodsByDate: r.payload.periodsByDate }, d))));
}

/** The bucket and object a Firebase Storage link points at (with or without a download token), or null for any other link. */
export function proofObjectOf(url: string): { bucket: string; object: string } | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "firebasestorage.googleapis.com") return null;
    const m = /^\/v0\/b\/([^/]+)\/o\/(.+)$/.exec(u.pathname);
    return m ? { bucket: m[1], object: decodeURIComponent(m[2]) } : null;
  } catch { return null; }
}

/**
 * Where an uploaded proof lives (see api/upload/student-permission-proof): only links to our own upload are accepted.
 * `uid` limits it to one uploader's folder; `bucket` (the project's own bucket) refuses a link into anyone else's.
 */
export function isOwnProofUrl(url: string, collegeId: string, uid?: string, bucket?: string): boolean {
  const o = proofObjectOf(url);
  if (!o || (bucket && o.bucket !== bucket)) return false;
  const prefix = uid ? `student-permission-proofs/${collegeId}/${uid}/` : `student-permission-proofs/${collegeId}/`;
  return o.object.startsWith(prefix) && !o.object.includes("..");
}

/** The project's own storage bucket, when it is configured (the same value the Admin SDK is initialised with). */
export const ownProofBucket = (): string | undefined => process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || undefined;

/**
 * Is proof required for a request of this type? Most specific wins: the department's own setting,
 * then the college's; within one level a type-level entry (item, then its group) beats the level's
 * general `proofRequired`. `layers` is [department limits, college limits].
 */
export function resolveProofRequired(layers: readonly (Partial<PermissionLimits> | undefined)[], typeKeys: readonly string[]): boolean {
  for (const l of layers) {
    for (const k of typeKeys) if (typeof l?.proofByType?.[k] === "boolean") return l.proofByType[k];
    if (typeof l?.proofRequired === "boolean") return l.proofRequired;
  }
  return DEFAULT_LIMITS.proofRequired;
}

/** Is proof collected after the event for this type? Department before college, item before group. Missing = false. */
export function resolveProofLater(layers: readonly (Partial<PermissionLimits> | undefined)[], typeKeys: readonly string[]): boolean {
  for (const l of layers) {
    for (const k of typeKeys) if (typeof l?.proofLaterByType?.[k] === "boolean") return l.proofLaterByType[k];
  }
  return false;
}

/**
 * The proof deadline + reminders for this type. Same order as proof required: the department's setting before the college's;
 * within one level the item, then its group, then the level's general rule. Nothing set = 7 days, reminders on.
 */
export function resolveProofDue(layers: readonly (Partial<PermissionLimits> | undefined)[], typeKeys: readonly string[]): ProofDueRule {
  for (const l of layers) {
    for (const k of typeKeys) { const r = l?.proofDueByType?.[k]; if (r) return r; }
    if (l?.proofDue) return l.proofDue;
  }
  return DEFAULT_PROOF_DUE;
}

/** The last day to upload proof: the last covered day plus `days`; undefined for 0 days (no deadline) or no covered days. */
export function proofDueDateOf(coverageDates: readonly string[], days: number): string | undefined {
  if (!(days > 0) || coverageDates.length === 0) return undefined;
  return shiftDate([...coverageDates].sort().at(-1)!, days);
}

/** The roles allowed to raise this type (department's setting first, then the college's); null = no restriction. */
export function resolveRequesters(layers: readonly (Partial<PermissionLimits> | undefined)[], typeKeys: readonly string[]): string[] | null {
  for (const l of layers) for (const k of typeKeys) if (l?.requestersByType?.[k]?.length) return l.requestersByType[k];
  return null;
}

/**
 * Hours each stage of `chain` may take, aligned with it (null = no limit). Per stage the department's setting wins over the
 * college's; `layers` is [department limits, college limits].
 */
export function resolveStageHours(layers: readonly (Partial<PermissionLimits> | undefined)[], chain: readonly string[]): (number | null)[] {
  const of = (approver: string) => {
    for (const l of layers) {
      const h = l?.stageHours?.[approver];
      if (typeof h === "number" && h >= 1) return h;
    }
    return null;
  };
  // An either / or step takes the shortest limit set for any of its approvers.
  return chain.map((stage) => {
    const hours = stageOptions(stage).map(of).filter((h): h is number => h !== null);
    return hours.length > 0 ? Math.min(...hours) : null;
  });
}

/** Do two period choices share at least one period? "ALL" overlaps with anything. */
export function periodsOverlap(a: "ALL" | readonly number[], b: "ALL" | readonly number[]): boolean {
  if (a === "ALL" || b === "ALL") return true;
  const set = new Set(a);
  return b.some((p) => set.has(p));
}

/** The periods a request covers on `date`: that day's own choice when the request sets one per day, else the whole-request choice. */
export const periodsOn = <P extends "ALL" | readonly number[]>(p: { periods: P; periodsByDate?: Record<string, P> }, date: string): P =>
  p.periodsByDate?.[date] ?? p.periods;

/** Keeps the per-day choices that fall on a class day; returns them with the union of what is left (the request's overall `periods`). */
export function normalizePeriodsByDate(byDate: Record<string, "ALL" | number[]> | undefined, classDays: readonly string[], fallback: "ALL" | number[]) {
  if (!byDate) return { periods: fallback, periodsByDate: undefined };
  const kept: Record<string, "ALL" | number[]> = {};
  for (const d of classDays) kept[d] = byDate[d] ?? fallback;
  const all = Object.values(kept);
  const periods = all.includes("ALL") ? "ALL" as const : Array.from(new Set(all.flat() as number[])).sort((a, b) => a - b);
  return { periods, periodsByDate: kept };
}

export const mayRequest =(allowed: readonly string[] | null, actorRoles: readonly string[]) => !allowed || allowed.some((r) => actorRoles.includes(r));

/** A system ceiling, not a setting: approval writes one coverage document per class day in a single transaction. */
export const MAX_REQUEST_DAYS = 366;

/**
 * A system ceiling on students x class days in one request. An approval writes every day for every student in one
 * transaction, and Firestore refuses a request over 10 MB; this stays at about half of that. The default cap of 100
 * students fits a full year.
 */
export const MAX_STUDENT_DAYS = 40_000;

/** Why these dates cannot be used with this academic calendar, or null when they can. */
export function calendarError(fromDate: string, toDate: string, calendar: DateWindow | null | undefined): string | null {
  if (!calendar) return null;
  if (calendar.from > calendar.to) return "The academic calendars of these students have no dates in common. Raise a separate request for each year";
  if (fromDate >= calendar.from && toDate <= calendar.to) return null;
  return `Choose dates within the academic calendar, ${dmy(calendar.from)} to ${dmy(calendar.to)}`;
}

/** Problems with a request against the effective limits and category switches - empty means acceptable. */
export function checkLimits(
  input: { categoryId: string; otherCategory?: string; fromDate: string; toDate: string; proof: { url: string; name: string }[] },
  limits: PermissionLimits,
  opts: { studentCount: number; typeDisabled: boolean; /** Today in IST (YYYY-MM-DD); when given, backdating is checked. */ today?: string; /** The students' academic calendar (calendarWindow.ts). */ calendar?: DateWindow | null; /** Class days the request covers, when known. */ classDays?: number }
): string[] {
  const errors: string[] = [];
  if (!findCategory(input.categoryId)) errors.push("Choose a valid permission type");
  else if (opts.typeDisabled) errors.push("This type of permission isn't enabled for this department");
  if (input.categoryId.startsWith("other") && !input.otherCategory?.trim()) {
    errors.push("Specify the custom permission type");
  }
  if (spanDays(input.fromDate, input.toDate) > MAX_REQUEST_DAYS) errors.push(`A request can cover at most ${MAX_REQUEST_DAYS} days`);
  const outside = calendarError(input.fromDate, input.toDate, opts.calendar);
  if (outside) errors.push(outside);
  if (opts.today && input.fromDate < shiftDate(opts.today, -limits.maxBackdateDays)) {
    errors.push(limits.maxBackdateDays === 0 ? "A request can't start in the past" : `A request can't start more than ${limits.maxBackdateDays} day${limits.maxBackdateDays === 1 ? "" : "s"} in the past`);
  }
  if (limits.proofRequired && input.proof.length === 0) errors.push("Attach proof (an invitation, registration or letter)");
  if (opts.studentCount > limits.maxStudentsPerRequest) errors.push(`A request can include at most ${limits.maxStudentsPerRequest} students`);
  if (opts.studentCount < 1) errors.push("Select at least one student");
  if (opts.classDays && opts.studentCount * opts.classDays > MAX_STUDENT_DAYS) {
    errors.push(`${opts.studentCount} students over ${opts.classDays} class days is too large for one request. Choose up to ${Math.floor(MAX_STUDENT_DAYS / opts.classDays)} students, or fewer days, and raise the rest separately`);
  }
  return errors;
}

/**
 * Hours between `now` and the start (IST midnight) of the first day. Negative
 * for a request about a day already under way or past - allowed, but "late".
 */
export function noticeHours(now: Date, fromDate: string): number {
  const [y, m, d] = fromDate.split("-").map(Number);
  return Math.round(((istDateFromParts(y, m, d).getTime() - now.getTime()) / 3_600_000) * 10) / 10;
}

export const isLate = (hours: number, preferred: number) => hours < preferred;

export interface RequesterHolds {
  /** Heads the department the students belong to. */
  isHodOfDepartment: boolean;
  isVicePrincipal: boolean;
  isPrincipal: boolean;
}

/** A route with only the approvers `keep` accepts; a step left with nobody is dropped. */
export const keepApprovers = (route: readonly StageId[], keep: (approver: StageId) => boolean): StageId[] =>
  route.flatMap((step) => {
    const kept = stageOptions(step).filter(keep);
    return kept.length > 0 ? [joinStage(kept)] : [];
  });

/**
 * The configured route minus any stage the requester themselves occupies - a
 * faculty member who is the HOD of the student's department must not approve
 * their own request. If nothing is left, it goes to the Principal; a Principal
 * (nobody above them in the college) has no one to route to.
 */
export function buildChain(route: readonly StageId[], holds: RequesterHolds): StageId[] {
  const own = new Set<PermissionStage>([
    ...(holds.isHodOfDepartment ? (["HOD"] as const) : []),
    ...(holds.isVicePrincipal ? (["VICE_PRINCIPAL"] as const) : []),
    ...(holds.isPrincipal ? (["PRINCIPAL"] as const) : []),
  ]);
  const chain = keepApprovers(route, (s) => !own.has(s as PermissionStage));
  if (chain.length > 0) return chain;
  // A Principal's own request goes to the Vice Principal (any overseer but the requester may decide it).
  return holds.isPrincipal ? ["VICE_PRINCIPAL"] : ["PRINCIPAL"];
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : fallback;
  return Math.min(hi, Math.max(lo, v));
};

const KNOWN_TYPE_KEYS = new Set([...PERMISSION_GROUPS.map((g) => g.id), ...PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.id))]);
const typeKeyKnown = (k: string) => KNOWN_TYPE_KEYS.has(k);

/**
 * Keeps configured limits inside sane bounds. Anything else stored (an old "longest request" setting) is dropped.
 */
export function clampLimits(l: Partial<PermissionLimits> | undefined): Partial<PermissionLimits> | undefined {
  if (!l) return undefined;
  const out: Partial<PermissionLimits> = {};
  if (l.advanceNoticeHours !== undefined) out.advanceNoticeHours = clamp(l.advanceNoticeHours, 0, 720, 24);
  if (l.maxStudentsPerRequest !== undefined) out.maxStudentsPerRequest = clamp(l.maxStudentsPerRequest, 1, 500, 100);
  if (l.maxBackdateDays !== undefined) out.maxBackdateDays = clamp(l.maxBackdateDays, 0, 90, 7);
  if (l.proofRequired !== undefined) out.proofRequired = !!l.proofRequired;
  if (l.proofByType !== undefined) {
    const byType = Object.fromEntries(Object.entries(l.proofByType ?? {}).filter(([k, v]) => typeKeyKnown(k) && typeof v === "boolean"));
    if (Object.keys(byType).length > 0) out.proofByType = byType;
  }
  if (l.proofLaterByType !== undefined) {
    const byType = Object.fromEntries(Object.entries(l.proofLaterByType ?? {}).filter(([k, v]) => typeKeyKnown(k) && typeof v === "boolean"));
    if (Object.keys(byType).length > 0) out.proofLaterByType = byType;
  }
  const cleanDue = (r: unknown): ProofDueRule | null => {
    const v = r as Partial<ProofDueRule> | null | undefined;
    if (!v || typeof v.days !== "number" || !Number.isFinite(v.days)) return null;
    return { days: clamp(v.days, 0, 90, DEFAULT_PROOF_DUE.days), remind: v.remind !== false };
  };
  if (l.proofDue !== undefined) { const r = cleanDue(l.proofDue); if (r) out.proofDue = r; }
  if (l.proofDueByType !== undefined) {
    const byType: Record<string, ProofDueRule> = {};
    for (const [k, v] of Object.entries(l.proofDueByType ?? {})) { const r = cleanDue(v); if (r && typeKeyKnown(k)) byType[k] = r; }
    if (Object.keys(byType).length > 0) out.proofDueByType = byType;
  }
  if (l.stageHours !== undefined) {
    const hours: Record<string, number> = {};
    for (const [stage, h] of Object.entries(l.stageHours ?? {})) {
      if (stage in PERMISSION_STAGE_LABELS && typeof h === "number" && Number.isFinite(h) && h >= 1) hours[stage] = clamp(h, 1, 720, 24);
    }
    if (Object.keys(hours).length > 0) out.stageHours = hours;
  }
  if (l.delegatedFaculty && typeof l.delegatedFaculty.uid === "string" && l.delegatedFaculty.uid) {
    out.delegatedFaculty = { uid: l.delegatedFaculty.uid.slice(0, 128), name: String(l.delegatedFaculty.name ?? "").slice(0, 200) };
  }
  if (l.requestersByType !== undefined) {
    const out2: Record<string, string[]> = {};
    for (const [k, roles] of Object.entries(l.requestersByType ?? {})) {
      const kept = Array.isArray(roles) ? Array.from(new Set(roles.filter((r) => r in REQUESTER_ROLE_LABELS))) : [];
      if (typeKeyKnown(k) && kept.length > 0) out2[k] = kept;
    }
    if (Object.keys(out2).length > 0) out.requestersByType = out2;
  }
  return out;
}
