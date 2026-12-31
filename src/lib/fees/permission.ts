import type { FeePermission, FeePermissionKind, FeePermissionPart, FeePermissionReason, FeePermissionStatus, StudentFeeAccount } from "@/types/fees";
import { instalmentStates } from "./rules";

// Fee payment permission (types/fees.ts FeePermission) - pure rules, no Firestore.
// What the student pays after the permission was given (paid - paidAtGrant) fills its parts in order. A part is
// late the day AFTER its date (paying on the date is on time). While the permission is open, the amount still owed
// under it whose date has not passed is not overdue; anything else overdue on the account stays overdue.

export const PERMISSION_REASONS: { value: FeePermissionReason; label: string }[] = [
  { value: "UPI_LIMIT", label: "UPI Limit Issue" },
  { value: "LOAN_PENDING", label: "Education Loan Pending" },
  { value: "SCHOLARSHIP_AWAITED", label: "Scholarship Awaited" },
  { value: "FINANCIAL_DIFFICULTY", label: "Financial Difficulty" },
  { value: "OTHER", label: "Other" },
];
export const reasonLabel = (r: FeePermissionReason, text?: string) =>
  r === "OTHER" ? (text?.trim() || "Other") : PERMISSION_REASONS.find((x) => x.value === r)?.label ?? r;

export const STATUS_LABEL: Record<FeePermissionStatus, string> = {
  ACTIVE: "Active", PART_PAID: "Part Paid", COMPLETED: "Completed", MISSED: "Missed", CANCELLED: "Cancelled", REPLACED: "Replaced",
};

/** The status as shown: "Part 1 Paid" / "Part 2 Paid" (how many parts of a split are paid in full), else STATUS_LABEL. */
export function statusLabelOf(state: Pick<PermissionState, "status" | "next">): string {
  if (state.status === "PART_PAID" && state.next) return `Part ${state.next.no - 1} Paid`;
  return STATUS_LABEL[state.status];
}

/** A split is paid in 2 or 3 parts. */
export const SPLIT_PARTS = [2, 3] as const;
export const MAX_SPLIT_PARTS = 3;

export const MAX_REASON_TEXT = 300;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The last date a permission may run to: 30 June of the academic year's closing year ("2026-27" -> 2027-06-30). */
export function academicYearEnd(academicYear: string): string {
  const start = Number(academicYear.slice(0, 4));
  return `${start + 1}-06-30`;
}

type Acct = Pick<StudentFeeAccount, "instalments" | "paid" | "heads" | "balance">;

/** What a staff member is offered first: what is overdue now, else the next instalment still due (never > balance). */
export function defaultAmount(a: Acct, today: string): number {
  const st = instalmentStates(a, today);
  const overdue = st.filter((x) => x.overdue).reduce((n, x) => n + x.due, 0);
  const next = st.find((x) => x.due > 0)?.due ?? 0;
  return Math.max(0, Math.min(a.balance, overdue > 0 ? overdue : next));
}

export interface PermissionInput { kind: FeePermissionKind; parts: FeePermissionPart[]; reason: FeePermissionReason; reasonText?: string }

/** Checks and cleans what was entered. Returns the error message (form-label words) or the clean input. */
export function checkPermissionInput(raw: unknown, ctx: { today: string; balance: number; academicYear: string; extendAmount?: number }):
  { error: string } | { input: PermissionInput & { amount: number } } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const kind = b.kind === "SPLIT" ? "SPLIT" : b.kind === "EXTEND" ? "EXTEND" : null;
  if (!kind) return { error: "Select Extend Date or Split Payment." };
  const reason = PERMISSION_REASONS.find((r) => r.value === b.reason)?.value;
  if (!reason) return { error: "Select a reason." };
  const reasonText = typeof b.reasonText === "string" ? b.reasonText.trim() : "";
  if (reason === "OTHER" && !reasonText) return { error: "Enter the reason." };
  if (reasonText.length > MAX_REASON_TEXT) return { error: `Keep the reason within ${MAX_REASON_TEXT} characters.` };
  const rawParts = Array.isArray(b.parts) ? b.parts : [];
  if (kind === "SPLIT" && (rawParts.length < 2 || rawParts.length > MAX_SPLIT_PARTS)) return { error: "Enter 2 or 3 parts of the split payment." };
  if (kind === "EXTEND" && rawParts.length !== 1) return { error: "Enter the amount and the date." };
  const want = rawParts.length;
  const parts: FeePermissionPart[] = [];
  const end = academicYearEnd(ctx.academicYear);
  for (const [i, p] of rawParts.entries()) {
    const x = (p ?? {}) as Record<string, unknown>;
    const amount = Number(x.amount);
    const date = typeof x.date === "string" ? x.date : "";
    const which = want > 1 ? ` for part ${i + 1}` : "";
    if (!Number.isInteger(amount) || amount <= 0) return { error: `Enter the amount${which} in whole rupees.` };
    if (!DATE.test(date)) return { error: `Select the date${which}.` };
    if (date < ctx.today) return { error: `The date${which} can't be before today.` };
    if (date > end) return { error: `The date${which} can't be after ${end.split("-").reverse().join("/")} (end of the academic year ${ctx.academicYear}).` };
    parts.push({ amount, date });
  }
  for (let i = 1; i < parts.length; i++) {
    if (parts[i].date <= parts[i - 1].date) return { error: `The date for part ${i + 1} must be after the date for part ${i}.` };
  }
  const amount = parts.reduce((n, p) => n + p.amount, 0);
  if (ctx.balance <= 0) return { error: "Nothing is due on this fee." };
  if (amount > ctx.balance) return { error: `That is more than the balance (Rs. ${ctx.balance}).` };
  // Extend Date moves the date of what is due now - its amount is fixed (`extendAmount`), never typed.
  if (kind === "EXTEND" && ctx.extendAmount !== undefined) {
    if (ctx.extendAmount <= 0) return { error: "Nothing is due now to extend. Use Split Payment instead." };
    if (amount !== ctx.extendAmount) return { error: `For Extend Date the amount is what is due (Rs. ${ctx.extendAmount}). It can't be changed.` };
  }
  // A split only divides what the student owes into 2 or 3 payments - it never lowers the fee, so the parts
  // must add up to the whole balance (a concession goes through Management).
  if (kind === "SPLIT" && amount !== ctx.balance) return { error: `The ${parts.length} parts must add up to the balance (Rs. ${ctx.balance}). A split can't reduce the fee.` };
  return { input: { kind, parts, reason, ...(reasonText ? { reasonText } : {}), amount } };
}

type Perm = Pick<FeePermission, "parts" | "amount" | "paidAtGrant" | "closed">;

export interface PermissionState {
  status: FeePermissionStatus;
  /** Paid towards it so far (capped at its amount). */
  paidTowards: number;
  /** Still owed under it. */
  owed: number;
  /** Of `owed`, what is past its date. */
  late: number;
  /** The part to pay now: its number, what is left of it (missed parts included) and its date. */
  next: { no: number; amount: number; date: string } | null;
  /** The last date of the permission. */
  until: string;
}

export function permissionState(p: Perm, a: Pick<StudentFeeAccount, "paid">, today: string): PermissionState {
  const until = p.parts[p.parts.length - 1]?.date ?? "";
  const paidTowards = Math.min(p.amount, Math.max(0, a.paid - p.paidAtGrant));
  const owed = p.amount - paidTowards;
  let cum = 0, late = 0, next: PermissionState["next"] = null;
  p.parts.forEach((part, i) => {
    cum += part.amount;
    if (today > part.date) late = Math.max(late, cum - paidTowards);
    if (!next && paidTowards < cum) next = { no: i + 1, amount: cum - paidTowards, date: part.date };
  });
  const base = { paidTowards, owed, late: Math.max(0, late), next, until };
  if (p.closed) return { ...base, status: p.closed.kind, owed: 0, late: 0, next: null };
  if (owed <= 0) return { ...base, status: "COMPLETED", next: null };
  if (late > 0) return { ...base, status: "MISSED" };
  if (p.parts.length > 1 && paidTowards >= p.parts[0].amount) return { ...base, status: "PART_PAID" };
  return { ...base, status: "ACTIVE" };
}

/** The account's overdue as of `today`, with a permission taken into account. `protectedAmount` = what the
 *  permission is holding back from being overdue. */
export function overdueWithPermission(a: Acct, p: Perm | null, today: string): { overdue: number; oldestDue: string | null; protectedAmount: number; baseOverdue: number } {
  const st = instalmentStates(a, today);
  const rows = st.filter((x) => x.overdue);
  const baseOverdue = rows.reduce((n, x) => n + x.due, 0);
  const oldestDue = rows[0]?.dueDate ?? null;
  if (!p) return { overdue: baseOverdue, oldestDue, protectedAmount: 0, baseOverdue };
  const s = permissionState(p, a, today);
  const held = Math.min(baseOverdue, Math.max(0, s.owed - s.late));
  return { overdue: baseOverdue - held, oldestDue: baseOverdue - held > 0 ? oldestDue : null, protectedAmount: held, baseOverdue };
}

/** The smallest online payment with a permission open: the part due now (whatever is left of it), else `fallback`. */
export function minimumOnlineWith(a: Pick<StudentFeeAccount, "paid" | "balance">, p: Perm | null, today: string, fallback: number): number {
  if (!p) return fallback;
  const s = permissionState(p, a, today);
  if (s.status === "COMPLETED" || s.status === "CANCELLED" || s.status === "REPLACED" || !s.next) return fallback;
  return Math.max(0, Math.min(s.next.amount, a.balance));
}

export type FeeStandingState = "CLEAR" | "PERMITTED" | "DUES";
export interface FeeStanding { state: FeeStandingState; overdue: number; until?: string; label: string }

/**
 * A student's fee standing for checks such as exams / hall tickets: CLEAR (nothing overdue), PERMITTED (overdue held
 * back by a permission, till its last date) or DUES (overdue not covered). No account = CLEAR (no fee raised).
 */
export function feeStanding(a: Acct | null, p: Perm | null, today: string): FeeStanding {
  if (!a) return { state: "CLEAR", overdue: 0, label: "No fee dues" };
  const o = overdueWithPermission(a, p, today);
  if (o.overdue > 0) return { state: "DUES", overdue: o.overdue, label: `Fee dues pending (Rs. ${o.overdue})` };
  if (o.protectedAmount > 0 && p) {
    const until = permissionState(p, a, today).until;
    return { state: "PERMITTED", overdue: 0, until, label: `Fee permission till ${until.split("-").reverse().join("/")}` };
  }
  return { state: "CLEAR", overdue: 0, label: "No fee dues" };
}

/** The permission that counts for an account: the newest one not cancelled / replaced. */
export function currentPermission<P extends Pick<FeePermission, "closed" | "createdAt">>(list: P[]): P | null {
  return list.filter((p) => !p.closed).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] ?? null;
}

/** May a new permission be given beside `existing`? Only once that one is completed or missed (it is then replaced);
 *  one still running is changed instead. */
export function newPermissionBlocked(existing: Perm | null, a: Pick<StudentFeeAccount, "paid">, today: string): string | null {
  if (!existing) return null;
  const s = permissionState(existing, a, today).status;
  return s === "ACTIVE" || s === "PART_PAID" ? "This student already has a fee permission running. Change it or cancel it instead." : null;
}

/** On a change: a part already paid in full stays exactly as it was (amount and date), and a permission with a paid
 *  part keeps its type. Returns the error message, or null. Pure. */
export function paidPartsChangeError(old: Pick<FeePermission, "kind" | "parts">, next: Pick<FeePermission, "kind" | "parts">, paidTowards: number): string | null {
  let cum = 0;
  for (const [i, part] of old.parts.entries()) {
    cum += part.amount;
    if (paidTowards < cum) break;
    if (next.kind !== old.kind) return "A part is already paid - the permission type can't change.";
    const n = next.parts[i];
    if (!n || n.amount !== part.amount || n.date !== part.date) return `Part ${i + 1} is already paid - its amount and date can't change.`;
  }
  return null;
}
