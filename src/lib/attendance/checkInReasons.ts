// The reason step of a check-in (pure rules; reads / writes in checkInReasonsServer.ts).
//
// A day the person checked in on and never checked out is Not Checked Out (pendingDay.ts). At their next check-in,
// every such day still open to correct (the correction window up to yesterday - sendWindow) with nothing sent for it
// yet is listed, and a reason is asked for each. Each reason becomes an attendance regularization (ask REASON,
// via CHECK_IN) that the approver decides like any other (regularizationServer.ts). This was "Forgot Check-Out".

import { isLegacyMissedCheckout } from "./pendingDay";
import { REASON_MAX, REASON_MIN, sendWindow } from "./regularization";

export interface MissedDay { date: string; checkIn: string; recordId: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The record's day: the id's `_YYYY-MM-DD` suffix (always written), else `dateKey`. */
export function recordDay(r: { id: string; dateKey?: unknown }): string | null {
  const fromId = r.id.slice(-10);
  if (DATE_RE.test(fromId)) return fromId;
  return typeof r.dateKey === "string" && DATE_RE.test(r.dateKey) ? r.dateKey : null;
}

export interface RecordLike {
  id: string;
  dateKey?: unknown;
  status?: string;
  checkIn?: string | null;
  checkOut?: string | null;
  remarks?: string | null;
  regularization?: unknown;
  forgotCheckOut?: { status?: string } | null;
  /** A holiday-work day (holidayWork.ts): never asked for a reason. */
  holidayWork?: unknown;
  suspendedDay?: string;
}

/**
 * The days (in the correction window, before today) the person checked in on and never checked out, not yet decided
 * and with no reason sent through the older Forgot Check-Out step: still PRESENT (nobody viewed the day since), Not
 * Checked Out, or closed Absent by the older missed-check-out sweep. A day corrected to anything else is left alone.
 * Days that already have a regularization are dropped by the server.
 */
export function missedDaysOf(records: RecordLike[], todayISO: string): MissedDay[] {
  const win = sendWindow(todayISO);
  if (!win) return [];
  const out: MissedDay[] = [];
  for (const r of records) {
    const day = recordDay(r);
    if (!day || day < win.from || day > win.to) continue;
    if (!r.checkIn || r.checkOut || r.forgotCheckOut || r.regularization || r.holidayWork || r.suspendedDay === "MAY") continue;
    const open = r.status === "PRESENT" || r.status === "NOT_CHECKED_OUT"
      || (r.status === "ABSENT" && isLegacyMissedCheckout(r.remarks));
    if (!open) continue;
    out.push({ date: day, checkIn: r.checkIn, recordId: r.id });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type ReasonsResult =
  | { ok: true; reasons: Record<string, string> }
  | { ok: false; missing: MissedDay[]; error: string };

/** A reason (REASON_MIN-REASON_MAX characters, as in My Attendance) for every missed day; extra dates are ignored. */
export function reasonsFor(days: MissedDay[], raw: unknown): ReasonsResult {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const reasons: Record<string, string> = {};
  const missing: MissedDay[] = [];
  for (const d of days) {
    const v = typeof given[d.date] === "string" ? (given[d.date] as string).trim() : "";
    if (v.length < REASON_MIN) missing.push(d);
    else reasons[d.date] = v.slice(0, REASON_MAX);
  }
  if (missing.length > 0) {
    return { ok: false, missing, error: `Give a reason (at least ${REASON_MIN} characters) for each day you didn't check out.` };
  }
  return { ok: true, reasons };
}
