// Rules on a single leave application, for every college:
//   - Earned Leave is at least EL_MIN_DAYS days.
//   - Casual Leave is at most CL_MAX_DAYS days at a time (back-to-back CL requests count together).
//   - Casual Leave is never joined to another leave: nothing but holidays / Sundays between them still joins them.
// On Duty is duty, not leave: it may sit beside Casual Leave. The automatic late check-in CL deduction is never a day
// away, so it joins nothing. Pure and client-safe; the server (leave/applications POST and EDIT) is the guard.
import { PENDING_LEAVE_STATUSES, isExpiredPending } from "./expiry";
import { leaveDateKey, leavePartOn, type LeaveSpan } from "./leaveDayParts";
import { dmy } from "@/lib/utils";
import type { LeaveTypeCode } from "@/types/leave";

export const CL_MAX_DAYS = 3;
export const EL_MIN_DAYS = 3;

export function dayLimitError(code: string | undefined, totalDays: number): string | null {
  if (code === "CL" && totalDays > CL_MAX_DAYS) return `Casual Leave can be at most ${CL_MAX_DAYS} days at a time.`;
  if (code === "EL" && totalDays < EL_MIN_DAYS) return `Earned Leave must be at least ${EL_MIN_DAYS} days.`;
  return null;
}

export interface JoinableLeave extends LeaveSpan {
  leaveTypeCode?: LeaveTypeCode;
  totalDays: number;
  status?: string;
  isLateAttendancePenalty?: boolean;
}

const DAY_MS = 86_400_000;
/** A gap longer than this many half days never joins two leaves. */
const MAX_GAP_HALVES = 120;

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOfDay = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The leave as a run of half days: day number * 2, + 1 for the afternoon. */
function halves(l: LeaveSpan): { start: number; end: number } | null {
  const from = leaveDateKey(l.fromDate), to = leaveDateKey(l.toDate);
  if (!from || !to) return null;
  return {
    start: dayNumber(from) * 2 + (leavePartOn(l, from) === "AN" ? 1 : 0),
    end: dayNumber(to) * 2 + (leavePartOn(l, to) === "FN" ? 0 : 1),
  };
}

/** No working half day between the two leaves. */
function joined(a: LeaveSpan, b: LeaveSpan, isDayOff: (iso: string) => boolean): boolean {
  const x = halves(a), y = halves(b);
  if (!x || !y) return false;
  const [first, second] = x.start <= y.start ? [x, y] : [y, x];
  const gap = second.start - first.end - 1;
  if (gap < 0 || gap > MAX_GAP_HALVES) return false;
  for (let h = first.end + 1; h < second.start; h++) if (!isDayOff(isoOfDay(Math.floor(h / 2)))) return false;
  return true;
}

function isLive(l: JoinableLeave, todayISO: string): boolean {
  if (l.isLateAttendancePenalty) return false;
  if (l.status === "APPROVED") return true;
  if (!(PENDING_LEAVE_STATUSES as readonly string[]).includes(l.status ?? "")) return false;
  return !isExpiredPending({ status: l.status as never, fromDate: l.fromDate as never, createdAt: (l as { createdAt?: unknown }).createdAt }, todayISO);
}

function range(l: LeaveSpan): string {
  const from = leaveDateKey(l.fromDate)!, to = leaveDateKey(l.toDate)!;
  return from === to ? dmy(from) : `${dmy(from)} to ${dmy(to)}`;
}

/** Why `candidate` can't sit beside the person's other leaves (`others`, without the one being edited), or null. */
export function casualLeaveJoinError(
  candidate: JoinableLeave,
  others: JoinableLeave[],
  isDayOff: (iso: string) => boolean,
  todayISO: string,
): string | null {
  if (candidate.leaveTypeCode === "OD") return null;
  const live = others.filter((l) => l.leaveTypeCode !== "OD" && isLive(l, todayISO));

  if (candidate.leaveTypeCode !== "CL") {
    const cl = live.find((l) => l.leaveTypeCode === "CL" && joined(candidate, l, isDayOff));
    return cl ? `This leave would join your Casual Leave (${range(cl)}). Casual Leave cannot be combined with other leave.` : null;
  }

  // The unbroken run of Casual Leave that the new request belongs to.
  const run: JoinableLeave[] = [candidate];
  let pool = live.filter((l) => l.leaveTypeCode === "CL");
  for (let i = 0; i < run.length; i++) {
    const next = pool.filter((l) => joined(run[i], l, isDayOff));
    run.push(...next);
    pool = pool.filter((l) => !next.includes(l));
  }
  for (const member of run) {
    const other = live.find((l) => l.leaveTypeCode !== "CL" && joined(member, l, isDayOff));
    if (other) return `This Casual Leave would join your leave of ${range(other)}. Casual Leave cannot be combined with other leave.`;
  }
  const total = run.reduce((n, l) => n + l.totalDays, 0);
  return run.length > 1 && total > CL_MAX_DAYS
    ? `With your Casual Leave of ${range(run[1])} this makes ${total} days in a row. Casual Leave can be at most ${CL_MAX_DAYS} days at a time.`
    : null;
}
