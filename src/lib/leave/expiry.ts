import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { notify } from "@/lib/notify";
import { transitionLeaveRequest, LeaveStateConflictError } from "./decisionTx";
import { REQUESTS_COL } from "./balanceEngine";
import { leaveDateKey } from "./leaveDayParts";
import type { LeaveRequest } from "@/types/leave";

// A leave request nobody decided before its first day had passed is EXPIRED: it leaves every approval queue, can no
// longer be approved / rejected / edited, no longer blocks the person's other dates, and shows in History as Expired.
// Nothing was ever committed for it (balance is only committed on approval - balanceEngine), so expiring is a status
// change only.
//
// "Passed" = today (IST) is after the first leave day. A request still undecided ON its first day can be decided that
// day (a sick leave applied in the morning is approved the same day); from the next day it is expired.
//
// The rule is pure (`isExpiredPending`) so every reader can apply it at once, and `expireLeaveRequests` then stores the
// status the first time anyone opens a queue / history / the apply form - so the stored status catches up lazily and
// the readers that only look at `status` (substitute cover, availability, the cover-request inbox) follow.

export const PENDING_LEAVE_STATUSES = [
  "PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT",
] as const;

export const LEAVE_EXPIRED_MESSAGE = "This leave request has expired because it was not decided before its start date.";

type Expirable = Pick<LeaveRequest, "status" | "fromDate"> & { createdAt?: unknown };

/** A leave applied after its first day (Sick Leave) can be decided for this many days after applying. */
export const BACKDATED_DECISION_DAYS = 3;

type Stamp = Parameters<typeof leaveDateKey>[0];

/** The last day ("YYYY-MM-DD") a request can be decided: its first leave day, or for a back-dated one, some days after
 *  it was applied. "" when unreadable. */
export function lastDecisionDay(r: { fromDate?: unknown; createdAt?: unknown }): string {
  const from = leaveDateKey(r.fromDate as Stamp);
  if (!from) return "";
  const applied = r.createdAt ? leaveDateKey(r.createdAt as Stamp) : "";
  if (!applied || from >= applied) return from;
  return new Date(Date.parse(`${applied}T00:00:00Z`) + BACKDATED_DECISION_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Still undecided, and its first day is before `todayISO` (IST "YYYY-MM-DD"; default = today). */
export function isExpiredPending(r: Expirable, todayISO: string = istDateKey()): boolean {
  if (!(PENDING_LEAVE_STATUSES as readonly string[]).includes(r.status)) return false;
  const last = lastDecisionDay(r);
  return !!last && last < todayISO;
}

/** The request as readers should see it: an undecided one past its start date reads as EXPIRED. */
export function withExpiry<T extends Expirable>(r: T, todayISO: string = istDateKey()): T {
  return isExpiredPending(r, todayISO) ? { ...r, status: "EXPIRED" } : r;
}

/** Stores EXPIRED on each of these requests that is still undecided and past its start date. Returns the ids stored.
 *  A request someone decided or edited meanwhile is left alone. Never throws for one request failing. */
export async function expireLeaveRequests(
  db: Firestore,
  collegeId: string,
  requests: LeaveRequest[],
  todayISO: string = istDateKey(),
): Promise<string[]> {
  const stored: string[] = [];
  for (const r of requests) {
    if (!isExpiredPending(r, todayISO)) continue;
    try {
      const now = new Date();
      await transitionLeaveRequest({
        db, collegeId, id: r.id,
        expected: { status: r.status, updatedAt: r.updatedAt },
        buildUpdate: () => ({ status: "EXPIRED", expiredAt: now, updatedAt: now }),
      });
      stored.push(r.id);
      if (r.uid) {
        await notify(
          db, collegeId, r.uid, "LEAVE_EXPIRED", "Leave Request Expired",
          "Your leave request expired because it was not decided before its start date. Apply again if you still need it.",
        ).catch(() => undefined);
      }
    } catch (err) {
      if (!(err instanceof LeaveStateConflictError)) console.error("[leave/expiry]", r.id, err);
    }
  }
  return stored;
}

// One college-wide sweep per server instance per minute: the approval queues call it on every open.
const lastSweep = new Map<string, number>();
const SWEEP_EVERY_MS = 60_000;

/** Every undecided request of the college that is past its start date -> EXPIRED. Throttled per instance. */
export async function expireStaleLeaves(db: Firestore, collegeId: string, opts: { force?: boolean } = {}): Promise<number> {
  const nowMs = Date.now();
  if (!opts.force && nowMs - (lastSweep.get(collegeId) ?? 0) < SWEEP_EVERY_MS) return 0;
  lastSweep.set(collegeId, nowMs);
  try {
    const snap = await REQUESTS_COL(collegeId, db).where("status", "in", [...PENDING_LEAVE_STATUSES]).get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest);
    return (await expireLeaveRequests(db, collegeId, rows)).length;
  } catch (err) {
    lastSweep.delete(collegeId);
    console.error("[leave/expiry sweep]", err);
    return 0;
  }
}
