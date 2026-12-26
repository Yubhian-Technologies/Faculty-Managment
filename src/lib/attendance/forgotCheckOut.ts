// Forgot Check-Out: a day the person checked in on but never checked out is closed Absent (closeMissedCheckouts).
// At their next check-in they give a reason for each such day of this month (from the 1st); the day stays Absent,
// tagged "waiting", until the approver accepts (the day becomes Present, check-out "not recorded") or rejects (stays
// Absent, with the remark). Pure rules here; reads / writes in forgotCheckOutServer.ts.
//
// Who decides (canDecideForgot): a faculty member's day - their HOD (own department + sub-departments) - and the
// Principal / VP; an HOD's / unit head's / VP's / staff member's - the Principal / VP; Office-Only Faculty and college
// staff - also the College Office; a Functional Unit member's - the unit head (functional-units routes), the HOD only
// views it; the Principal / VP may decide any of them. Nobody decides their own; the VP never decides the Principal's.

import { MISSED_CHECKOUT_REMARK } from "./closeMissedCheckouts";

export const FORGOT_COLLECTION = "forgotCheckOuts";
export const FORGOT_REASON_MIN = 3;
export const FORGOT_REASON_MAX = 300;
export const FORGOT_REMARK_MAX = 300;

export const FORGOT_PENDING_REMARK = "Checked in but not checked out - reason sent, waiting for a decision";
export const forgotAcceptedRemark = (by: string) => `Check-out not recorded - reason accepted by ${by}`;
export const forgotRejectedRemark = (by: string, remark: string) => `Checked in but not checked out - reason not accepted by ${by}: ${remark}`;

export type ForgotStatus = "PENDING" | "ACCEPTED" | "REJECTED";

/** What the attendance record carries once a reason was sent (badges / reports). */
export interface ForgotCheckOutMark {
  status: ForgotStatus;
  reason: string;
  submittedAt: Date;
  decidedByName?: string;
  decidedAt?: Date;
  remark?: string;
}

export interface MissedDay { date: string; checkIn: string; recordId: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The first day the check-in screen asks about: the 1st of this month. */
export const forgotWindowStart = (todayISO: string) => `${todayISO.slice(0, 8)}01`;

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
  forgotCheckOut?: { status?: string } | null;
  /** A holiday-work day (holidayWork.ts): never asked for a Forgot Check-Out reason. */
  holidayWork?: unknown;
}

/**
 * The days of this month (before today) the person checked in on and never checked out, with no reason sent yet:
 * still PRESENT (nobody viewed the day since) or closed Absent by closeMissedCheckouts. A day an HOD corrected to
 * anything else is left alone.
 */
export function missedDaysOf(records: RecordLike[], todayISO: string): MissedDay[] {
  const from = forgotWindowStart(todayISO);
  const out: MissedDay[] = [];
  for (const r of records) {
    const day = recordDay(r);
    if (!day || day < from || day >= todayISO) continue;
    if (!r.checkIn || r.checkOut || r.forgotCheckOut || r.holidayWork) continue;
    const closedForIt = r.status === "ABSENT" && r.remarks === MISSED_CHECKOUT_REMARK;
    if (r.status !== "PRESENT" && !closedForIt) continue;
    out.push({ date: day, checkIn: r.checkIn, recordId: r.id });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type ReasonsResult =
  | { ok: true; reasons: Record<string, string> }
  | { ok: false; missing: MissedDay[]; error: string };

/** A reason (3-300 characters) for every missed day; extra dates are ignored. */
export function reasonsFor(days: MissedDay[], raw: unknown): ReasonsResult {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const reasons: Record<string, string> = {};
  const missing: MissedDay[] = [];
  for (const d of days) {
    const v = typeof given[d.date] === "string" ? (given[d.date] as string).trim() : "";
    if (v.length < FORGOT_REASON_MIN) missing.push(d);
    else reasons[d.date] = v.slice(0, FORGOT_REASON_MAX);
  }
  if (missing.length > 0) {
    return { ok: false, missing, error: "Give a reason for each day you didn't check out." };
  }
  return { ok: true, reasons };
}

export interface ForgotDecider {
  uid: string;
  /** Session role (College Admin -> PRINCIPAL, Department Office -> HOD). */
  role: string;
  /** HOD: own departments + sub-departments (facultyManageableDepartmentNames). */
  departments?: string[];
}

export interface ForgotTarget {
  uid: string;
  /** "HOD" for an HOD seat, else the login role. */
  role: string;
  department: string;
  officeOnly?: boolean;
  /** A Functional Unit member: the unit head decides (functional-units routes). */
  unitRouted?: boolean;
}

export function canDecideForgot(d: ForgotDecider, t: ForgotTarget): boolean {
  if (!d.uid || d.uid === t.uid) return false;
  if (d.role === "PRINCIPAL") return true;
  if (d.role === "VICE_PRINCIPAL") return t.role !== "PRINCIPAL";
  if (t.unitRouted) return false;
  if (d.role === "HOD") {
    return t.role === "PANEL_MEMBER" && !t.officeOnly && !!t.department && (d.departments ?? []).includes(t.department);
  }
  if (d.role === "COLLEGE_OFFICE") return !!t.officeOnly || t.role === "COLLEGE_STAFF";
  return false;
}

/** Who sees it in their list (decide or view): deciders, and the HOD of a unit member / office-only faculty of their departments. */
export function canSeeForgot(d: ForgotDecider, t: ForgotTarget): boolean {
  if (canDecideForgot(d, t)) return true;
  if (d.uid === t.uid) return false;
  return d.role === "HOD" && t.role === "PANEL_MEMBER" && !!t.department && (d.departments ?? []).includes(t.department);
}

/** Whose turn it is, for notifications: HOD, Principal / VP, College Office, or the unit head. */
export function approverKindOf(t: ForgotTarget): "UNIT_HEAD" | "HOD" | "OFFICE" | "PRINCIPAL" {
  if (t.unitRouted) return "UNIT_HEAD";
  if (t.officeOnly || t.role === "COLLEGE_STAFF") return "OFFICE";
  if (t.role === "PANEL_MEMBER") return "HOD";
  return "PRINCIPAL";
}

export type DecisionInput = { ok: true; accept: boolean; remark: string } | { ok: false; error: string };

export function cleanDecision(body: { action?: unknown; remark?: unknown }): DecisionInput {
  const accept = body.action === "ACCEPT";
  if (!accept && body.action !== "REJECT") return { ok: false, error: "Choose Accept or Reject." };
  const remark = typeof body.remark === "string" ? body.remark.trim().slice(0, FORGOT_REMARK_MAX) : "";
  if (!accept && remark.length < FORGOT_REASON_MIN) return { ok: false, error: "Enter a remark to reject." };
  return { ok: true, accept, remark };
}

/** The record change a decision makes. Accept: Present (unless the day was corrected to something else meanwhile). */
export function recordUpdateFor(
  record: { status?: string; checkOut?: string | null },
  accept: boolean, by: string, remark: string, mark: ForgotCheckOutMark, now: Date,
): Record<string, unknown> {
  const decided: ForgotCheckOutMark = { ...mark, status: accept ? "ACCEPTED" : "REJECTED", decidedByName: by, decidedAt: now, ...(remark ? { remark } : {}) };
  const untouched = record.status === "ABSENT" && !record.checkOut;
  if (!untouched) return { forgotCheckOut: decided, updatedAt: now };
  return accept
    ? { status: "PRESENT", remarks: forgotAcceptedRemark(by), forgotCheckOut: decided, updatedAt: now }
    : { remarks: forgotRejectedRemark(by, remark), forgotCheckOut: decided, updatedAt: now };
}
