// Attendance Permissions (Faculty Attendance > Permissions tab): a standing permission for a faculty member (or, from
// the Principal / VP, an HOD / unit head) to check IN by a later time and / or check OUT from an earlier time, on
// chosen weekdays between two dates (at most 6 months). One document per permission:
// colleges/{c}/attendancePermissions/{id}. Server side: attendancePermissionServer.ts.
//
// Rules:
//   - Check In By becomes that day's late cut-off (the later of it and the college's own - e.g. a forenoon leave's
//     1 PM): 08:30 permission, 08:31 check-in = Late, and counts toward "3 late = 0.5 CL". Stored on the day's record
//     as `lateAfter` + `attendancePermission`, so every Late badge / count follows it unchanged. (The older one-day
//     permissions - `permittedCheckInTime` - still excuse their whole day, as before.)
//   - Check Out From: from that time the check-out needs no early reason; classes still left must be adjusted.
//   - One active permission per person per day. A grant may start back inside the correction window (this month,
//     until the 25th); every covered day up to today is re-judged (late count / CL added or taken back).

export const MAX_PERMISSION_SPAN_DAYS = 184;
export const MAX_PERMISSION_REASON = 500;
export const WEEKDAYS = [1, 2, 3, 4, 5, 6] as const; // Mon..Sat (Sunday is never a working day here)
export const WEEKDAY_LABELS: Record<number, string> = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat" };

export type PermissionStatus = "PENDING" | "ACTIVE" | "REJECTED" | "REVOKED" | "CANCELLED";

export interface PermissionHistoryEntry {
  at: string;
  byUid: string;
  byName: string;
  action: "GRANTED" | "EDITED" | "ENDED" | "REQUESTED" | "APPROVED" | "MODIFIED_AND_APPROVED" | "REJECTED" | "CANCELLED";
  note?: string;
}

export interface PermissionRangeValues {
  from: string;
  to: string;
  weekdays: number[];
  checkInBy: string | null;
  checkOutFrom: string | null;
}

export interface AttendancePermission {
  id: string;
  collegeId: string;
  uid: string;
  name: string;
  department: string;
  role: string;
  from: string; // YYYY-MM-DD
  to: string;
  weekdays: number[];
  checkInBy: string | null; // HH:MM
  checkOutFrom: string | null;
  reason: string;
  status: PermissionStatus;
  /** Original values submitted by the requester, preserved if the approver modifies them before accepting. */
  requestedRange?: PermissionRangeValues;
  decisionNote?: string;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: string;
  grantedBy: string;
  grantedByName: string;
  grantedByRole: string;
  createdAt: string;
  updatedAt: string;
  history: PermissionHistoryEntry[];
}

/** What is snapshotted on a day's attendance record when a permission applied to it. */
export interface DayPermissionSnapshot {
  id: string;
  checkInBy: string | null;
  checkOutFrom: string | null;
  /** The cut-off the day would have had without the permission (restored if the permission stops covering it). */
  baseLateAfter: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

export function weekdayOf(dateISO: string): number {
  return new Date(`${dateISO}T00:00:00Z`).getUTCDay();
}

export function addDays(dateISO: string, n: number): string {
  const d = new Date(`${dateISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Inclusive day count. */
export function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The earliest date a grant / edit may reach back to: the 1st of this month until the 25th, else today. */
export function correctionWindowStart(today: string): string {
  return Number(today.slice(8, 10)) <= 25 ? `${today.slice(0, 8)}01` : today;
}

/** The later of two "HH:MM" times. */
export function laterTime(a: string, b: string): string {
  return toMin(a) >= toMin(b) ? a : b;
}

export function coversDate(p: Pick<AttendancePermission, "status" | "from" | "to" | "weekdays">, dateISO: string): boolean {
  return p.status === "ACTIVE" && p.from <= dateISO && dateISO <= p.to && p.weekdays.includes(weekdayOf(dateISO));
}

/** Two permissions share at least one day. */
export function overlaps(a: Pick<AttendancePermission, "from" | "to" | "weekdays">, b: Pick<AttendancePermission, "from" | "to" | "weekdays">): boolean {
  const from = a.from > b.from ? a.from : b.from;
  const to = a.to < b.to ? a.to : b.to;
  if (from > to) return false;
  const shared = a.weekdays.filter((d) => b.weekdays.includes(d));
  if (shared.length === 0) return false;
  // A short overlap may miss a shared weekday entirely.
  for (let d = from, i = 0; d <= to && i < 7; d = addDays(d, 1), i++) if (shared.includes(weekdayOf(d))) return true;
  return false;
}

/** Days of the permission from `from` to `to` (both clamped to it). */
export function coveredDates(p: Pick<AttendancePermission, "status" | "from" | "to" | "weekdays">, from: string, to: string): string[] {
  const out: string[] = [];
  const start = from > p.from ? from : p.from;
  const end = to < p.to ? to : p.to;
  for (let d = start; d <= end; d = addDays(d, 1)) if (p.weekdays.includes(weekdayOf(d))) out.push(d);
  return out;
}

/** The day's cut-off with a permission: Check In By, unless the day's own (e.g. a forenoon leave's) is later. */
export function lateAfterWith(base: string, checkInBy: string | null | undefined): string {
  return checkInBy ? laterTime(base, checkInBy) : base;
}

export function permissionPhase(p: Pick<AttendancePermission, "status" | "from" | "to">, today: string): "PENDING" | "ACTIVE" | "UPCOMING" | "ENDED" | "REVOKED" | "REJECTED" | "CANCELLED" {
  if (p.status === "PENDING") return "PENDING";
  if (p.status === "REJECTED") return "REJECTED";
  if (p.status === "CANCELLED") return "CANCELLED";
  if (p.status === "REVOKED") return "REVOKED";
  if (p.to < today) return "ENDED";
  if (p.from > today) return "UPCOMING";
  return "ACTIVE";
}

export interface PermissionInput {
  from: string;
  to: string;
  weekdays: number[];
  checkInBy: string | null;
  checkOutFrom: string | null;
  reason: string;
}

/**
 * A request / grant / edit, checked. `lateAfter` = the college's cut-off, `endTime` = its End Time (null = not set).
 * `keepFrom` = an edit/approval that leaves an existing (possibly older) From date as it was.
 * `noBackdate` = requester mode: no dates before `ctx.today` are allowed.
 */
export function cleanPermissionInput(
  raw: unknown,
  ctx: { today: string; lateAfter: string; endTime: string | null; keepFrom?: string; noBackdate?: boolean },
): { ok: true; value: PermissionInput } | { ok: false; error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
  const from = str("from");
  const to = str("to");
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, error: "Select the From and To dates." };
  if (to < from) return { ok: false, error: "The To date must be on or after the From date." };
  if (spanDays(from, to) > MAX_PERMISSION_SPAN_DAYS) return { ok: false, error: "A permission can run for at most 6 months. Give a new one for the next semester." };
  if (ctx.noBackdate && from < ctx.today) {
    return { ok: false, error: "Backdates are not allowed. Select today or a future date." };
  }
  const windowStart = correctionWindowStart(ctx.today);
  if (from < windowStart && from !== ctx.keepFrom) {
    return { ok: false, error: `The From date can't be before ${dmyOf(windowStart)} - earlier days can no longer be corrected.` };
  }
  if (to < windowStart) return { ok: false, error: "These dates can no longer be corrected." };
  const weekdays = Array.isArray(r.weekdays)
    ? [...new Set(r.weekdays.map(Number))].filter((d) => (WEEKDAYS as readonly number[]).includes(d)).sort()
    : [];
  if (weekdays.length === 0) return { ok: false, error: "Select at least one day of the week." };
  const checkInBy = str("checkInBy") || null;
  const checkOutFrom = str("checkOutFrom") || null;
  if (!checkInBy && !checkOutFrom) return { ok: false, error: "Enter a Check In By time, a Check Out From time, or both." };
  if (checkInBy && !TIME_RE.test(checkInBy)) return { ok: false, error: "Enter the Check In By time as HH:MM." };
  if (checkOutFrom && !TIME_RE.test(checkOutFrom)) return { ok: false, error: "Enter the Check Out From time as HH:MM." };
  if (checkInBy && toMin(checkInBy) <= toMin(ctx.lateAfter)) {
    return { ok: false, error: `Check In By must be after the college's late cut-off (${ctx.lateAfter}) - no permission is needed before it.` };
  }
  if (checkOutFrom) {
    if (!ctx.endTime) return { ok: false, error: "The college has no End Time set (Settings > Attendance Timings), so check-out has no early rule to excuse." };
    if (toMin(checkOutFrom) >= toMin(ctx.endTime)) return { ok: false, error: `Check Out From must be before the college's End Time (${ctx.endTime}).` };
  }
  if (checkInBy && checkOutFrom && toMin(checkOutFrom) <= toMin(checkInBy)) return { ok: false, error: "Check Out From must be after Check In By." };
  const reason = str("reason").slice(0, MAX_PERMISSION_REASON);
  if (!reason) return { ok: false, error: "Enter a reason." };
  return { ok: true, value: { from, to, weekdays, checkInBy, checkOutFrom, reason } };
}

function dmyOf(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "Mon-Sat", "Mon, Wed, Fri". */
export function weekdaysLabel(days: number[]): string {
  const s = [...days].sort();
  if (s.length === 6) return "Mon-Sat";
  if (s.length === 5 && !s.includes(6)) return "Mon-Fri";
  return s.map((d) => WEEKDAY_LABELS[d] ?? String(d)).join(", ");
}

/** Whether a late day was counted ("3 late = 0.5 CL") and whether it is late now - for re-judging a day. */
export function lateCountChange(rec: {
  checkIn?: string | null; source?: string; lateExcused?: unknown; permittedCheckInTime?: string | null; lateAfter?: string | null;
}, newLateAfter: string, isLate: (checkIn: string | null | undefined, permitted?: string | null, lateAfter?: string | null) => boolean): "ADD" | "REMOVE" | null {
  if (!rec.checkIn || rec.lateExcused || rec.source === "IMPORTED") return null;
  const was = isLate(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter);
  const now = isLate(rec.checkIn, rec.permittedCheckInTime, newLateAfter);
  if (was && !now) return "REMOVE";
  if (!was && now) return "ADD";
  return null;
}
