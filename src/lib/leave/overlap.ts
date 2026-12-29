import { istDateKey } from "@/lib/attendance/istTime";
import { isExpiredPending, PENDING_LEAVE_STATUSES } from "./expiry";
import { leaveDateKey, leavePartOn, type LeaveSpan } from "./leaveDayParts";
import { dmy } from "@/lib/utils";

// A person may have several leave requests at once (approved or waiting for a decision) as long as no two of them
// cover the same day. A forenoon leave and an afternoon leave on one day do not clash; anything else on a shared day
// does (a whole day, or the same half). Expired / rejected / cancelled requests and the automatic late-check-in
// deduction never block.

interface ExistingLeave extends LeaveSpan {
  status?: string;
  isLateAttendancePenalty?: boolean;
}

/** Most days looked at in one comparison (a year-long Summer Vacation is the longest realistic span). */
const MAX_DAYS = 400;

function addDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Whether two leave spans share a day on an overlapping part of it. */
export function spansClash(a: LeaveSpan, b: LeaveSpan): boolean {
  const aFrom = leaveDateKey(a.fromDate), aTo = leaveDateKey(a.toDate);
  const bFrom = leaveDateKey(b.fromDate), bTo = leaveDateKey(b.toDate);
  if (!aFrom || !aTo || !bFrom || !bTo) return false;
  let day = aFrom > bFrom ? aFrom : bFrom;
  const last = aTo < bTo ? aTo : bTo;
  for (let i = 0; day <= last && i < MAX_DAYS; i++, day = addDay(day)) {
    const pa = leavePartOn(a, day), pb = leavePartOn(b, day);
    if (!pa || !pb) continue;
    if (pa === "FULL" || pb === "FULL" || pa === pb) return true;
  }
  return false;
}

/** The first of `existing` that would clash with `candidate`, or null. */
export function findLeaveClash<T extends ExistingLeave>(
  existing: T[],
  candidate: LeaveSpan,
  todayISO: string = istDateKey(),
): T | null {
  for (const r of existing) {
    if (r.isLateAttendancePenalty) continue;
    const live = r.status === "APPROVED" || (PENDING_LEAVE_STATUSES as readonly string[]).includes(r.status ?? "");
    if (!live) continue;
    if (isExpiredPending({ status: r.status as never, fromDate: r.fromDate as never, createdAt: (r as { createdAt?: unknown }).createdAt }, todayISO)) continue;
    if (spansClash(r, candidate)) return r;
  }
  return null;
}

/** The message shown when `clash` blocks a new request. */
export function clashMessage(clash: ExistingLeave): string {
  const from = leaveDateKey(clash.fromDate), to = leaveDateKey(clash.toDate);
  const range = from === to ? dmy(from) : `${dmy(from)} to ${dmy(to)}`;
  return clash.status === "APPROVED"
    ? `You already have an approved leave (${range}) covering one or more of these dates.`
    : `You already have a leave request awaiting a decision (${range}) covering one or more of these dates. Choose other dates, or cancel that request first.`;
}
