// Each college's rule for the automatic Casual Leave deduction for late check-ins: on / off, and "every N late
// check-ins deduct X days". The College Office sets it (Staff Timings). Stored at
// colleges/{c}/settings/lateDeduction; not set = on, 3 late check-ins -> 0.5 CL, the rule before it could be changed.

export interface LateDeductionRule {
  enabled: boolean;
  lateCount: number;
  days: number;
}

export const DEFAULT_LATE_DEDUCTION: LateDeductionRule = { enabled: true, lateCount: 3, days: 0.5 };
export const MAX_LATE_COUNT = 31;
export const MAX_DEDUCTION_DAYS = 5;

export const lateDeductionRef = (db: FirebaseFirestore.Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("lateDeduction");

/** Validates what the College Office sends; throws a readable message. */
export function cleanLateDeduction(raw: unknown): LateDeductionRule {
  const r = (raw ?? {}) as { enabled?: unknown; lateCount?: unknown; days?: unknown };
  if (typeof r.enabled !== "boolean") throw new Error("Choose whether the deduction is on or off.");
  const lateCount = Number(r.lateCount);
  if (!Number.isInteger(lateCount) || lateCount < 1 || lateCount > MAX_LATE_COUNT) throw new Error(`Late check-ins must be a whole number from 1 to ${MAX_LATE_COUNT}.`);
  const days = Number(r.days);
  if (!(days >= 0.5 && days <= MAX_DEDUCTION_DAYS && Number.isInteger(days * 2))) throw new Error(`CL days must be from 0.5 to ${MAX_DEDUCTION_DAYS}, in half days.`);
  return { enabled: r.enabled, lateCount, days };
}

/** A stored value read leniently: missing or unreadable = the default rule. */
export function readLateDeduction(stored: unknown): LateDeductionRule {
  try {
    return cleanLateDeduction({ ...DEFAULT_LATE_DEDUCTION, ...((stored ?? {}) as object) });
  } catch {
    return DEFAULT_LATE_DEDUCTION;
  }
}

export const lateDeductionText = (r: LateDeductionRule) =>
  r.enabled
    ? `Every ${r.lateCount} late check-in${r.lateCount === 1 ? "" : "s"} deducts ${r.days} day${r.days === 1 ? "" : "s"} of Casual Leave.`
    : "Late check-ins do not deduct Casual Leave.";
