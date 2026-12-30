// Exam fee rules, pure: late fee slabs, what a student may tick, and how a payment is recorded.
import type { ExamFeeItem, ExamFeeNotification, ExamFeePaidSubject, ExamFeeSlab, ExamFeeSubject, ExamRegistration } from "@/types/examFees";
import { examHeldLabel } from "@/lib/examResults/sheet";
import { semLabel } from "@/lib/academic/format";
import { dmy } from "@/lib/utils";

export const MAX_FEE = 100_000;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Today's fine (IST date "YYYY-MM-DD"), or null once payment has closed. */
export function fineFor(n: { lastDate: string; slabs: ExamFeeSlab[] }, today: string): number | null {
  if (today <= n.lastDate) return 0;
  return n.slabs.find((s) => today <= s.lastDate)?.fine ?? null;
}

/** The last day any payment is taken. */
export const closingDate = (n: { lastDate: string; slabs: ExamFeeSlab[] }) => n.slabs[n.slabs.length - 1]?.lastDate ?? n.lastDate;

/** What to charge: the subjects, plus whatever of today's fine the student has not paid yet. */
export function chargeFor(items: ExamFeeItem[], fineToday: number, finePaid: number) {
  const fees = items.reduce((sum, i) => sum + i.fee, 0);
  const fine = Math.max(0, fineToday - finePaid);
  return { fees, fine, total: fees + fine };
}

/** A subject a student can be asked to pay for. */
export const payable = (s: ExamFeeSubject) => s.offered && s.fee > 0;

export type Picked = { ok: true; items: ExamFeeItem[] } | { ok: false; error: string };

/** The ticked subjects with their fees from the notification - the browser only names them. */
export function pickItems(subjects: ExamFeeSubject[], eligible: Set<string>, paid: Record<string, unknown>, ids: unknown): Picked {
  const wanted = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && !!x))] : [];
  if (wanted.length === 0) return { ok: false, error: "Select at least one subject." };
  const byId = new Map(subjects.map((s) => [s.subjectId, s]));
  const items: ExamFeeItem[] = [];
  for (const id of wanted) {
    const s = byId.get(id);
    if (!s || !eligible.has(id) || !payable(s)) return { ok: false, error: "A selected subject is not open for payment. Reload the page." };
    if (paid[id]) return { ok: false, error: `The fee for ${s.name} is already paid.` };
    items.push({ subjectId: id, code: s.code, name: s.name, fee: s.fee });
  }
  return { ok: true, items };
}

/** Records a successful payment. A subject already paid by another order is not taken again: its share
 *  comes back as `duplicate`, to be refunded. */
export function applyExamPayment(
  reg: ExamRegistration,
  p: { id: string; amount: number; fine: number; items: ExamFeeItem[] },
  receiptNo: string,
  now: string,
): { registration: ExamRegistration; duplicate: number } {
  const paid: Record<string, ExamFeePaidSubject> = { ...reg.paid };
  const added: string[] = [];
  let duplicate = 0;
  for (const i of p.items) {
    if (paid[i.subjectId]) { duplicate += i.fee; continue; }
    paid[i.subjectId] = { ...i, paymentId: p.id, receiptNo, paidAt: now };
    added.push(i.subjectId);
  }
  if (added.length === 0) return { registration: reg, duplicate: p.amount };
  return {
    duplicate,
    registration: {
      ...reg, paid, finePaid: reg.finePaid + p.fine, updatedAt: now,
      payments: [...reg.payments, { paymentId: p.id, receiptNo, amount: p.amount, fine: p.fine, subjectIds: added, at: now }],
    },
  };
}

/** A payment refunded in full: its subjects can be paid again. Repeating it changes nothing. */
export function releaseExamPayment(reg: ExamRegistration, paymentId: string, now: string): ExamRegistration {
  const entry = reg.payments.find((x) => x.paymentId === paymentId && !x.refundedAt);
  if (!entry) return reg;
  const paid = Object.fromEntries(Object.entries(reg.paid).filter(([, s]) => s.paymentId !== paymentId));
  return {
    ...reg, paid, finePaid: Math.max(0, reg.finePaid - entry.fine), updatedAt: now,
    payments: reg.payments.map((x) => (x === entry ? { ...x, refundedAt: now } : x)),
  };
}

/** A notification with a declaration is paid only once the student ticked it (checked again on the server). */
export function declarationError(n: Pick<ExamFeeNotification, "declaration">, agreed: unknown): string | null {
  return n.declaration?.trim() && agreed !== true ? "Tick the declaration to pay." : null;
}

export type NotificationInput = Pick<
  ExamFeeNotification,
  "title" | "instructions" | "declaration" | "courseKey" | "courseName" | "courseIds" | "year" | "semester" | "regulation" | "branches" | "examType" | "examMonth" | "target" | "lastDate" | "slabs"
>;

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => text(x, 200)).filter(Boolean))].slice(0, 100) : []);
const whole = (v: unknown, min: number, max: number) => (Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : null);

/** The dates of a notification (also what "extend" may change). */
export function cleanDates(lastDateIn: unknown, slabsIn: unknown): { ok: true; lastDate: string; slabs: ExamFeeSlab[] } | { ok: false; error: string } {
  const lastDate = text(lastDateIn, 10);
  if (!DATE.test(lastDate)) return { ok: false, error: "Enter the last date without fine." };
  const slabs: ExamFeeSlab[] = [];
  let previous = { lastDate, fine: 0 };
  for (const raw of Array.isArray(slabsIn) ? slabsIn.slice(0, 5) : []) {
    const s = raw as { lastDate?: unknown; fine?: unknown };
    const day = text(s?.lastDate, 10);
    const fine = whole(s?.fine, 1, MAX_FEE);
    if (!DATE.test(day) || day <= previous.lastDate) return { ok: false, error: "Each late fee date must be after the date before it." };
    if (fine === null) return { ok: false, error: "Enter the fine in whole rupees." };
    if (fine <= previous.fine) return { ok: false, error: "Each fine must be higher than the one before it." };
    previous = { lastDate: day, fine };
    slabs.push(previous);
  }
  return { ok: true, lastDate, slabs };
}

export function cleanNotification(raw: unknown): { ok: true; value: NotificationInput } | { ok: false; error: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, error });
  const title = text(b.title, 120);
  if (!title) return bad("Enter a title.");
  const courseKey = text(b.courseKey, 200);
  const courseIds = list(b.courseIds);
  if (!courseKey || courseIds.length === 0) return bad("Select a course.");
  const year = whole(b.year, 1, 8);
  if (year === null) return bad("Select a year.");
  const semester = whole(b.semester, 1, 16);
  if (semester === null) return bad("Select a semester.");
  const examType = b.examType;
  if (examType !== "REGULAR" && examType !== "SUPPLEMENTARY" && examType !== "REVALUATION") return bad("Select the exam type.");
  const examMonth = text(b.examMonth, 7);
  if (!MONTH.test(examMonth)) return bad("Select the exam month.");
  let target: NotificationInput["target"];
  if (examType === "REVALUATION") {
    const t = (b.target ?? {}) as { examType?: unknown; examHeld?: unknown };
    if ((t.examType !== "REGULAR" && t.examType !== "SUPPLEMENTARY") || !MONTH.test(text(t.examHeld, 7))) return bad("Select the exam being revalued.");
    target = { examType: t.examType, examHeld: text(t.examHeld, 7) };
  }
  const dates = cleanDates(b.lastDate, b.slabs);
  if (!dates.ok) return dates;
  return {
    ok: true,
    value: {
      title, instructions: text(b.instructions, 2000), declaration: text(b.declaration, 1000), courseKey, courseName: text(b.courseName, 120), courseIds, year, semester,
      regulation: text(b.regulation, 20), branches: list(b.branches), examType, examMonth, ...(target ? { target } : {}),
      lastDate: dates.lastDate, slabs: dates.slabs,
    },
  };
}

/**
 * The alert the notification's students get on release (and when its dates change), saying how it concerns them:
 * Regular = their semester's exams, Supplementary = subjects they still have to clear, Revaluation = the exam they sat.
 * Who gets it: eligibleStudents (subjects.ts).
 */
/** Exam Cell > Send Reminder: to a student who has not paid yet, while payment is open. */
export function reminderAlert(n: Pick<ExamFeeNotification, "title" | "lastDate" | "slabs">, today: string): { title: string; message: string } {
  const last = n.slabs.length ? n.slabs[n.slabs.length - 1].lastDate : n.lastDate;
  const by = today <= n.lastDate
    ? `Pay by ${dmy(n.lastDate)} without late fee${n.slabs.length ? `, or up to ${dmy(last)} with late fee` : ""}.`
    : `The last date without late fee is over; pay with late fee by ${dmy(last)}.`;
  return { title: `Exam Fee Reminder: ${n.title}`, message: `You have not paid the exam fee yet. Select your subjects and pay from Exam Fees. ${by}` };
}

export function releaseAlert(
  n: Pick<ExamFeeNotification, "title" | "examType" | "examMonth" | "year" | "semester" | "lastDate" | "slabs" | "target">,
  kind: "released" | "dates-changed",
): { title: string; message: string } {
  const sem = `Semester ${semLabel(n.semester, n.year)}`;
  const month = examHeldLabel(n.examMonth);
  const what = n.examType === "SUPPLEMENTARY"
    ? `You have subjects to clear: the ${sem} Supplementary exam fee (${month}) is open.`
    : n.examType === "REVALUATION"
      ? `Revaluation is open for the ${sem} ${n.target?.examType === "SUPPLEMENTARY" ? "Supplementary" : "Regular"} exam you sat in ${examHeldLabel(n.target?.examHeld)}.`
      : `The exam fee for your ${sem} Regular exams (${month}) is open.`;
  const last = n.slabs.length ? n.slabs[n.slabs.length - 1].lastDate : n.lastDate;
  const by = `Pay by ${dmy(n.lastDate)}${n.slabs.length ? ` without late fee, or up to ${dmy(last)} with late fee` : ""}.`;
  return kind === "released"
    ? { title: `Exam Fee Open: ${n.title}`, message: `${what} Select your subjects and pay from Exam Fees. ${by}` }
    : { title: `Exam Fee Dates Changed: ${n.title}`, message: `The last dates have changed. ${by}` };
}
