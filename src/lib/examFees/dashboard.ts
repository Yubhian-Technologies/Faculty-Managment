// Exam Cell > Exam Fees > one notification: the exam's dashboard. Pure - the server hands in the notification, the
// students it is for (eligibleStudents), its registrations and its payments, and gets back every figure the page
// shows: headline counts, where each student stands, branch by branch, payments per day, subject registrations and
// the pending list. Nothing is stored.
//
// A student stands in exactly one place:
//   APPLIED        paid at least one subject (refunded subjects don't count)
//   BLOCKED        nothing paid, blocked by the Exam Cell
//   NOT_COMPLETED  nothing paid, opened a payment that never succeeded (bank / card failed, cancelled, still open)
//   NOT_STARTED    nothing paid, never opened a payment
// Pending = BLOCKED + NOT_COMPLETED + NOT_STARTED. Students who paid but are no longer in the list (a status change)
// still count as applied, so the money always adds up.

import type { ExamFeeNotification, ExamRegistration } from "@/types";
import { compareRollNumbers } from "@/lib/students/listOrder";

export type PendingStatus = "NOT_STARTED" | "NOT_COMPLETED" | "BLOCKED";

export interface DashStudent { id: string; rollNumber: string; name: string; branch: string; section: string }
export interface DashPayment { studentId: string; status: string; createdAt: string; amount: number; refundedAmount?: number }

export interface BranchRow {
  branch: string; eligible: number; applied: number; pending: number; notStarted: number; notCompleted: number; blocked: number;
  /** Applied as a whole percent of eligible (null when nobody is eligible). */
  percent: number | null; collected: number; lateFee: number;
}
export interface PendingRow { studentId: string; rollNumber: string; name: string; branch: string; section: string; status: PendingStatus; lastTried: string | null; blockedReason: string | null }
export interface DayRow { date: string; payments: number; late: boolean }
export interface SubjectRow { subjectId: string; code: string; name: string; branches: string[]; registered: number; collected: number }

export interface ExamFeeDashboard {
  totals: {
    eligible: number; applied: number; pending: number; notStarted: number; notCompleted: number; blocked: number;
    percent: number | null; collected: number; lateFee: number; latePayers: number; refunds: number; refundedAmount: number;
  };
  branches: BranchRow[];
  days: DayRow[];
  subjects: SubjectRow[];
  pending: PendingRow[];
}

const FAILED = new Set(["INITIATED", "FAILED", "ABORTED"]);
const pct = (part: number, whole: number) => (whole > 0 ? Math.floor((part / whole) * 100 + 1e-9) : null);
/** "2026-12-29T09:17:01Z" -> the IST day "2026-12-29". */
export const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 10);

export function buildDashboard(
  n: Pick<ExamFeeNotification, "lastDate" | "subjects">,
  students: DashStudent[],
  registrations: ExamRegistration[],
  payments: DashPayment[],
): ExamFeeDashboard {
  const regOf = new Map(registrations.map((r) => [r.studentId, r]));
  const liveSubjects = (r: ExamRegistration | undefined) => (r ? Object.keys(r.paid ?? {}).length : 0);
  const lastTry = new Map<string, string>();
  for (const p of payments) {
    if (!FAILED.has(p.status)) continue;
    const cur = lastTry.get(p.studentId);
    if (!cur || p.createdAt > cur) lastTry.set(p.studentId, p.createdAt);
  }

  const byBranch = new Map<string, BranchRow>();
  const row = (branch: string) => {
    let b = byBranch.get(branch);
    if (!b) { b = { branch, eligible: 0, applied: 0, pending: 0, notStarted: 0, notCompleted: 0, blocked: 0, percent: null, collected: 0, lateFee: 0 }; byBranch.set(branch, b); }
    return b;
  };
  const money = (r: ExamRegistration) => (r.payments ?? []).filter((p) => !p.refundedAt).reduce((t, p) => t + p.amount, 0);

  const pending: PendingRow[] = [];
  const counted = new Set<string>();
  for (const s of students) {
    counted.add(s.id);
    const b = row(s.branch);
    b.eligible++;
    const r = regOf.get(s.id);
    if (liveSubjects(r) > 0) { b.applied++; continue; }
    b.pending++;
    const status: PendingStatus = r?.blocked ? "BLOCKED" : lastTry.has(s.id) ? "NOT_COMPLETED" : "NOT_STARTED";
    if (status === "BLOCKED") b.blocked++; else if (status === "NOT_COMPLETED") b.notCompleted++; else b.notStarted++;
    pending.push({ studentId: s.id, rollNumber: s.rollNumber, name: s.name, branch: s.branch, section: s.section, status, lastTried: lastTry.get(s.id) ?? null, blockedReason: r?.blocked?.reason ?? null });
  }
  // Money by branch, from every registration (also students no longer in the list).
  let latePayers = 0;
  for (const r of registrations) {
    const b = row(r.branch || "");
    b.collected += money(r);
    b.lateFee += r.finePaid ?? 0;
    if ((r.finePaid ?? 0) > 0) latePayers++;
    if (!counted.has(r.studentId) && liveSubjects(r) > 0) { b.applied++; b.eligible++; }
  }
  const branches = [...byBranch.values()].filter((b) => b.eligible || b.collected)
    .map((b) => ({ ...b, percent: pct(b.applied, b.eligible) }))
    .sort((a, b) => a.branch.localeCompare(b.branch));

  // Payments per IST day (refunded ones left out); a day after the last date is late.
  const perDay = new Map<string, number>();
  for (const r of registrations) for (const p of r.payments ?? []) {
    if (p.refundedAt) continue;
    const d = istDay(p.at);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const days = [...perDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, payments: count, late: date > n.lastDate }));

  const subjects = n.subjects.filter((x) => x.offered).map((x) => ({ subjectId: x.subjectId, code: x.code, name: x.name, branches: x.branches, registered: 0, collected: 0 }));
  const subjectOf = new Map(subjects.map((x) => [x.subjectId, x]));
  for (const r of registrations) for (const p of Object.values(r.paid ?? {})) {
    const x = subjectOf.get(p.subjectId);
    if (x) { x.registered++; x.collected += p.fee; }
  }

  const sum = (k: keyof BranchRow) => branches.reduce((t, b) => t + (b[k] as number), 0);
  const refunded = payments.filter((p) => (p.refundedAmount ?? 0) > 0);
  const eligible = sum("eligible"), applied = sum("applied");
  return {
    totals: {
      eligible, applied, pending: sum("pending"), notStarted: sum("notStarted"), notCompleted: sum("notCompleted"), blocked: sum("blocked"),
      percent: pct(applied, eligible), collected: sum("collected"), lateFee: sum("lateFee"), latePayers,
      refunds: refunded.length, refundedAmount: refunded.reduce((t, p) => t + (p.refundedAmount ?? 0), 0),
    },
    branches,
    days,
    subjects: subjects.sort((a, b) => a.code.localeCompare(b.code)),
    pending: pending.sort((a, b) => a.branch.localeCompare(b.branch) || compareRollNumbers(a.rollNumber, b.rollNumber)),
  };
}

/** Who a reminder goes to: pending students who can still pay (not blocked) and have a login. */
export const remindable = (d: ExamFeeDashboard, uidOf: Map<string, string>) =>
  d.pending.filter((p) => p.status !== "BLOCKED").map((p) => uidOf.get(p.studentId)).filter((u): u is string => !!u);
