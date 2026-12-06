import { z } from "zod";
import { getISTParts, istDateKey } from "@/lib/attendance/istTime";
import { GatePassError } from "./errors";
import type { GatePass, GatePassAction, GatePassCapacity, GatePassStatus, StudentView } from "./types";

// Pure rules: no I/O, no clock calls (the time is always passed in).

export const REASON_MIN = 3;
export const REASON_MAX = 300;
/** A start time may be this many minutes in the past (phone and server clocks drift). */
export const CLOCK_GRACE_MINUTES = 5;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time.");

export const gatePassInputSchema = z.object({
  reason: z.string().trim().min(REASON_MIN, `Enter a reason of ${REASON_MIN} to ${REASON_MAX} characters.`).max(REASON_MAX, `Enter a reason of ${REASON_MIN} to ${REASON_MAX} characters.`),
  fromTime: hhmm,
  toTime: hhmm,
});
export type GatePassInput = z.infer<typeof gatePassInputSchema>;

export const gatePassActionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "CANCEL", "REVOKE"]),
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

/** The requested window must start about now or later, and end after it starts and after now (same day). */
export function checkWindow(fromTime: string, toTime: string, now: Date, collegeEndTime?: string | null): void {
  const from = minutesOf(fromTime), to = minutesOf(toTime), at = nowMinutes(now);
  if (collegeEndTime && to > minutesOf(collegeEndTime)) throw new GatePassError("INVALID", `Valid Until can't be later than the college end time (${collegeEndTime}).`);
  if (to <= from) throw new GatePassError("INVALID", "Valid Until must be later than Leave At.");
  if (from < at - CLOCK_GRACE_MINUTES) throw new GatePassError("INVALID", "Leave At can't be earlier than the current time.");
  if (to <= at) throw new GatePassError("INVALID", "Valid Until has already passed.");
}

/** The window is over: another day, or past the end minute. Worked out from the time - never stored. */
export function isExpired(pass: Pick<GatePass, "passDate" | "toTime">, now: Date): boolean {
  const today = istDateKey(now);
  return pass.passDate < today || (pass.passDate === today && nowMinutes(now) > minutesOf(pass.toTime));
}

/** An APPROVED pass inside its window, from the start minute to the end minute inclusive. */
export function isValidNow(pass: Pick<GatePass, "status" | "passDate" | "fromTime" | "toTime">, now: Date): boolean {
  if (pass.status !== "APPROVED" || pass.passDate !== istDateKey(now)) return false;
  const at = nowMinutes(now);
  return at >= minutesOf(pass.fromTime) && at <= minutesOf(pass.toTime);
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
