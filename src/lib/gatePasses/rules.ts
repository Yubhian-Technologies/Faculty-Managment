import { z } from "zod";
import { getISTParts, istDateKey } from "@/lib/attendance/istTime";
import { GatePassError } from "./errors";
import type { GatePass, GatePassAction, GatePassCapacity, GatePassPeriod, GatePassStatus, StudentView } from "./types";

// Pure rules: no I/O, no clock calls (the time is always passed in).

export const REASON_MIN = 3;
export const REASON_MAX = 300;
const MAX_PERIOD_NUMBER = 30;
/** Most extra minutes a pass may carry past its last period. */
export const GRACE_MAX = 60;
const graceSchema = z.number({ message: `Enter grace minutes from 0 to ${GRACE_MAX}.` }).int(`Enter whole minutes from 0 to ${GRACE_MAX}.`)
  .min(0, `Enter grace minutes from 0 to ${GRACE_MAX}.`).max(GRACE_MAX, `Grace can be at most ${GRACE_MAX} minutes.`).optional();

/** The first minute the pass lets the student out: the grace minutes BEFORE the first period starts (so he can leave early). */
export const hhmmMinus = (hhmmValue: string, minutes: number): string => {
  const total = Math.max(0, minutesOf(hhmmValue) - minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
export const validFromMinuteOf =(pass: Pick<GatePass, "fromTime"> & { graceMinutes?: number }) => Math.max(0, minutesOf(pass.fromTime) - (pass.graceMinutes ?? 0));

export const gatePassInputSchema = z.object({
  reason: z.string().trim().min(REASON_MIN, `Enter a reason of ${REASON_MIN} to ${REASON_MAX} characters.`).max(REASON_MAX, `Enter a reason of ${REASON_MIN} to ${REASON_MAX} characters.`),
  periods: z.array(z.number().int().min(1).max(MAX_PERIOD_NUMBER), { message: "Pick the periods you will be out for." })
    .min(1, "Pick the periods you will be out for.").max(MAX_PERIOD_NUMBER, "Pick the periods you will be out for."),
  graceMinutes: graceSchema,
});
export type GatePassInput = z.infer<typeof gatePassInputSchema>;

export const gatePassActionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "CANCEL", "REVOKE"]),
  /** Only used by APPROVE: the approver's own grace, replacing the student's request. */
  graceMinutes: graceSchema,
  remark: z.string().trim().max(REASON_MAX, `Enter a remark of ${REASON_MIN} to ${REASON_MAX} characters.`).optional(),
});

/** Run a zod parse and turn its first problem into a GatePassError. */
export function parseOrThrow<T>(schema: z.ZodType<T>, raw: unknown): T {
  const out = schema.safeParse(raw);
  if (!out.success) throw new GatePassError("INVALID", out.error.issues[0]?.message ?? "Check the details and try again.");
  return out.data;
}

export const minutesOf = (hhmmValue: string): number => {
  const [h, m] = hhmmValue.split(":").map(Number);
  return h * 60 + m;
};
export const nowMinutes = (now: Date) => { const p = getISTParts(now); return p.hour * 60 + p.minute; };

/** Gate Pass is for Day Scholars: a Regular student who is not a hosteller. */
export function checkEligibility(student: Pick<StudentView, "status" | "hosteller">): void {
  if (student.status !== "REGULAR" || student.hosteller === true) throw new GatePassError("NOT_ELIGIBLE", "Gate Pass is for Day Scholars.");
}

/**
 * The student's pick, checked against the class's real periods: they must exist, follow one another with no gap, and the
 * first one must not have started yet (a started period can't be given away - and nothing is ever marked for it yet, so
 * locking it costs no attendance reads or writes). Returns the periods with their clock ranges, in order.
 */
export function checkPeriods(chosen: readonly number[], timings: readonly GatePassPeriod[], now: Date): GatePassPeriod[] {
  const picked = Array.from(new Set(chosen)).sort((a, b) => a - b);
  for (let i = 1; i < picked.length; i++) {
    if (picked[i] !== picked[i - 1] + 1) throw new GatePassError("INVALID", "Pick periods that follow one another. A gate pass covers one continuous stretch of the day.");
  }
  const byNumber = new Map(timings.map((t) => [t.period, t]));
  const out = picked.map((n) => {
    const t = byNumber.get(n);
    if (!t) throw new GatePassError("INVALID", `Period ${n} is not in your class timings.`);
    return { period: t.period, startTime: t.startTime, endTime: t.endTime };
  });
  if (out.length === 0) throw new GatePassError("INVALID", "Pick the periods you will be out for.");
  if (minutesOf(out[0].startTime) <= nowMinutes(now)) throw new GatePassError("INVALID", `Period ${out[0].period} has already started. Pick periods that have not started yet.`);
  return out;
}

/** The pass's first period (or, for a time-only pass, its start time) has been reached. */
export function hasStarted(pass: Pick<GatePass, "passDate" | "fromTime">, now: Date): boolean {
  const today = istDateKey(now);
  return pass.passDate < today || (pass.passDate === today && nowMinutes(now) >= minutesOf(pass.fromTime));
}

/**
 * Over and no longer decidable: another day, or past the end minute - or a still-undecided period pass whose first
 * period has begun (approving it then would lock marks faculty may already have entered). Worked out from the time, never stored.
 */
export function isExpired(pass: Pick<GatePass, "passDate" | "toTime"> & Partial<Pick<GatePass, "status" | "fromTime" | "periods">>, now: Date): boolean {
  const today = istDateKey(now);
  if (pass.passDate < today || (pass.passDate === today && nowMinutes(now) > minutesOf(pass.toTime))) return true;
  return pass.status === "PENDING" && !!pass.periods?.length && !!pass.fromTime && hasStarted({ passDate: pass.passDate, fromTime: pass.fromTime }, now);
}

/**
 * Can the student withdraw this pass? A waiting request always (it frees their day). An APPROVED pass until it is over:
 * a withdrawal part-way through ends the pass and releases the periods that have not started, while the periods already
 * under way or done stay locked Absent (lockedPeriodsAfter).
 */
export function canWithdraw(pass: Pick<GatePass, "status" | "passDate" | "fromTime" | "toTime" | "periods">, now: Date): boolean {
  if (pass.status === "PENDING") return true;
  return pass.status === "APPROVED" && !isExpired(pass, now);
}

/**
 * Which of an approved pass's periods are locked ABSENT after `action`, or undefined when the action doesn't touch the lock.
 * APPROVE locks every period. CANCEL / REVOKE of an APPROVED pass (by the student, the HOD, the in-charge or the mentor)
 * release the periods that have not started; a period that has started stays locked (the student has already gone), so a
 * withdrawal during period 2 of a 4-period pass keeps periods 1 and 2 Absent and frees periods 3 and 4.
 */
export function lockedPeriodsAfter(current: Pick<GatePass, "status" | "passDate" | "periods">, action: GatePassAction, now: Date): number[] | undefined {
  const periods = current.periods;
  if (!periods?.length) return undefined;
  if (action === "APPROVE") return periods.map((p) => p.period);
  if (current.status !== "APPROVED" || (action !== "CANCEL" && action !== "REVOKE")) return undefined;
  const today = istDateKey(now), at = nowMinutes(now);
  return periods.filter((p) => current.passDate < today || (current.passDate === today && minutesOf(p.startTime) <= at)).map((p) => p.period);
}

/** An APPROVED pass inside its window, from the start minute to the end minute inclusive. */
export function isValidNow(pass: Pick<GatePass, "status" | "passDate" | "fromTime" | "toTime"> & Partial<Pick<GatePass, "graceMinutes">>, now: Date): boolean {
  if (pass.status !== "APPROVED" || pass.passDate !== istDateKey(now)) return false;
  const at = nowMinutes(now);
  return at >= validFromMinuteOf(pass) && at <= minutesOf(pass.toTime);
}

/** A PENDING or APPROVED pass holds its student's one slot for the day. */
export const holdsDayLock = (status: GatePassStatus) => status === "PENDING" || status === "APPROVED";

/** Facts about the actor, gathered by the service, that decide which capacity (if any) they hold. */
export interface ActorFacts { uid: string; headsDepartment: boolean }

/** Ordered: a person who is both HOD and mentor is recorded as HOD. Adding a capacity is one new entry. */
export const CAPACITIES: readonly { id: GatePassCapacity; holds: (pass: Pick<GatePass, "inchargeUid" | "mentorUid">, actor: ActorFacts) => boolean }[] = [
  { id: "HOD", holds: (_p, a) => a.headsDepartment },
  { id: "CLASS_INCHARGE", holds: (p, a) => !!p.inchargeUid && p.inchargeUid === a.uid },
  { id: "MENTOR", holds: (p, a) => !!p.mentorUid && p.mentorUid === a.uid },
];

/** The capacity this actor decides in, or null. Nobody decides their own request. */
export function capacityOf(pass: Pick<GatePass, "studentUid" | "inchargeUid" | "mentorUid">, actor: ActorFacts): GatePassCapacity | null {
  if (actor.uid === pass.studentUid) return null;
  return CAPACITIES.find((c) => c.holds(pass, actor))?.id ?? null;
}

/** The allowed transitions. Anything else is refused with a conflict. */
export function nextStatus(status: GatePassStatus, action: GatePassAction): GatePassStatus {
  if (status === "PENDING" && action === "APPROVE") return "APPROVED";
  if (status === "PENDING" && action === "REJECT") return "REJECTED";
  if ((status === "PENDING" || status === "APPROVED") && action === "CANCEL") return "CANCELLED";
  if (status === "APPROVED" && action === "REVOKE") return "REVOKED";
  if (status === "PENDING" && action === "REVOKE") throw new GatePassError("CONFLICT", "Only an approved pass can be revoked.");
  throw new GatePassError("CONFLICT", "This request has already been decided.");
}

export const needsRemark = (action: GatePassAction) => action === "REJECT" || action === "REVOKE";

export function checkRemark(action: GatePassAction, remark: string | undefined): void {
  if (needsRemark(action) && (remark ?? "").length < REASON_MIN) throw new GatePassError("INVALID", `Enter a remark of ${REASON_MIN} to ${REASON_MAX} characters.`);
}

/** "2026-12-06" -> "20261206" (pass numbers and counter ids). */
export const compactDate = (passDate: string) => passDate.replace(/-/g, "");

export const formatPassNumber = (passDate: string, count: number) => `GP-${compactDate(passDate)}-${String(count).padStart(3, "0")}`;
