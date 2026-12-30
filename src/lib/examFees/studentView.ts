import type { ExamFeeSlab } from "@/types/examFees";

// The student's Exam Fees page (app/(dashboard)/student/exam-fees): the last dates as steps (no late fee, then each
// late fee slab, then closed), with today's step marked, and why Pay is off. Pure; "today" is the server's IST date.

/** Attendance below this is tagged on the page - for the student's information only, it never blocks payment. */
export const LOW_ATTENDANCE_PERCENT = 75;

export interface FeeStep { until: string; fine: number; state: "past" | "current" | "later" }

export interface FeeSteps {
  steps: FeeStep[];
  /** Today's step, or null when payment has closed. */
  current: FeeStep | null;
  /** Days left in today's step, today included (1 = its last day). */
  daysLeft: number;
}

const dayNumber = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / 86_400_000;

export function feeSteps(lastDate: string, slabs: ExamFeeSlab[], today: string): FeeSteps {
  const all = [{ until: lastDate, fine: 0 }, ...slabs.map((s) => ({ until: s.lastDate, fine: s.fine }))];
  const at = all.findIndex((s) => today <= s.until);
  const steps: FeeStep[] = all.map((s, i) => ({ ...s, state: at === -1 || i < at ? "past" : i === at ? "current" : "later" }));
  const current = at === -1 ? null : steps[at];
  return { steps, current, daysLeft: current ? dayNumber(current.until) - dayNumber(today) + 1 : 0 };
}

export function daysLeftText(days: number): string {
  return days <= 1 ? "Last day today" : `${days} days left`;
}

/** Why Pay cannot be pressed yet ("" = it can). */
export function payBlocker(chosen: number, needsDeclaration: boolean, agreed: boolean): string {
  if (chosen === 0) return "Select at least one subject.";
  if (needsDeclaration && !agreed) return "Tick the declaration to pay.";
  return "";
}

export const EXAM_TYPE_LABEL: Record<string, string> = { REGULAR: "Regular", SUPPLEMENTARY: "Supplementary", REVALUATION: "Revaluation" };

/** "2027-01" -> "January 2027". */
export function examMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}
