import type {
  AttendanceRegularization, DayHalf, RegularizationApprover, RegularizationAsk, RegularizationKind, RegularizationOutcome,
} from "@/types/attendanceRegularization";
import { correctionWindowStart } from "./attendancePermission";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES, unitLabelForHeadRole } from "./collegeStaffUnits";
import { isPendingStatus } from "./pendingDay";

// Pure rules for putting a pending attendance day right (types/attendanceRegularization.ts). regularizationServer.ts
// does the reads and the one-transaction writes; every rule here is re-run there.

export const REASON_MIN = 5;
export const REASON_MAX = 300;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A leave type the person may ask for / the approver may map the day to. */
export interface LeaveChoice { code: string; name: string; halfDayAllowed: boolean; unlimited: boolean }

export const regularizationId = (uid: string, date: string) => `${uid}_${date}`;

/** The days a person may still send for: the correction window (the 26th-25th cycle, attendanceWindow.ts) up to yesterday. */
export function sendWindow(today: string): { from: string; to: string } | null {
  const from = correctionWindowStart(today);
  if (from >= today) return null;
  return { from, to: prevDay(today) };
}

export function prevDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Who decides a person's day - the same people who may correct their attendance by hand (attendance/manual):
 *  a Functional Unit member -> their unit head (lib/functionalUnits/leaveRoute.ts); an HOD, the VP or an office head
 *  -> the Principal / VP; faculty -> their HOD (Office-Only -> the College Office); unit staff -> their unit head (the
 *  College Office when the unit is not known). The Principal's own day has no approver. */
export function approverFor(target: { role?: string; seatRoles?: string[]; officeOnly?: boolean; department?: string; unitRouted?: boolean; noUnitHead?: boolean }): RegularizationApprover | null {
  const role = target.role ?? "";
  const seats = target.seatRoles ?? [];
  if (role === "PRINCIPAL") return null;
  if (target.unitRouted) return "UNIT_HEAD";
  if (role === "HOD" || role === "DEPARTMENT_OFFICE" || seats.includes("HOD") || role === "VICE_PRINCIPAL") return "PRINCIPAL";
  if ((COLLEGE_STAFF_UNIT_HEAD_ROLES as readonly string[]).includes(role)) return "PRINCIPAL";
  // Office-Only Faculty: the College Office (the Principal / VP may decide too - see canDecide).
  if (role === "PANEL_MEMBER") return target.officeOnly ? "COLLEGE_OFFICE" : "HOD";
  if (role === "COLLEGE_STAFF") return target.noUnitHead ? "PRINCIPAL" : UNIT_HEAD_BY_LABEL[(target.department ?? "").trim()] ?? "COLLEGE_OFFICE";
  return null;
}
// The unit labels of lib/attendance/collegeStaffUnits.ts, reversed: a staff member's `department` names their unit.
const UNIT_HEAD_BY_LABEL: Record<string, RegularizationApprover> = Object.fromEntries(
  COLLEGE_STAFF_UNIT_HEAD_ROLES.map((r) => [unitLabelForHeadRole(r) ?? r, r as RegularizationApprover])
);

/** Whether a viewer (by session role) decides a day sent to `approver`: the Principal any day, the VP any but the
 *  VP's own (the Principal's has no approver); the College Office also Office-Only faculty;
 *  everyone else only what is sent to them. A unit head decides through the Functional Units pages (canDecideUnitRoute);
 *  an HOD's department scope is checked by the server. */
export function canDecide(viewerRole: string, approver: RegularizationApprover, officeOnly?: boolean, targetRole?: string): boolean {
  if (viewerRole === "PRINCIPAL") return true;
  if (viewerRole === "VICE_PRINCIPAL") return targetRole !== "VICE_PRINCIPAL";
  if (approver === "UNIT_HEAD") return false;
  if (viewerRole === "COLLEGE_OFFICE" && officeOnly) return true;
  return viewerRole === approver;
}

/** What a viewer's inbox lists (the days sent to them; the Principal / VP also Office-Only faculty's). */
export function inboxApprovers(viewerRole: string): RegularizationApprover[] {
  if (viewerRole === "PRINCIPAL" || viewerRole === "VICE_PRINCIPAL") return ["PRINCIPAL", "COLLEGE_OFFICE"];
  if (viewerRole === "HOD") return ["HOD"];
  if (viewerRole === "COLLEGE_OFFICE") return ["COLLEGE_OFFICE"];
  if ((COLLEGE_STAFF_UNIT_HEAD_ROLES as readonly string[]).includes(viewerRole)) return [viewerRole as RegularizationApprover];
  return [];
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** Whether a day can be sent now: pending, inside the window, nothing open for it already. */
export function canSend(opts: { date: string; today: string; status: string; existing?: Pick<AttendanceRegularization, "status"> | null }): Checked<RegularizationKind> {
  if (!DATE_RE.test(opts.date)) return { ok: false, error: "Select a date." };
  const win = sendWindow(opts.today);
  if (!win || opts.date < win.from || opts.date > win.to) {
    return { ok: false, error: "A reason or leave can be sent only for an earlier day whose correction cycle (26th to the 25th of the next month) is still open." };
  }
  if (!isPendingStatus(opts.status)) return { ok: false, error: "This day is not waiting for a reason or leave." };
  if (opts.existing?.status === "PENDING") return { ok: false, error: "This day is already waiting for a decision." };
  if (opts.existing?.status === "DECIDED") return { ok: false, error: "This day has already been decided." };
  return { ok: true, value: opts.status };
}

const cleanTime = (v: unknown) => (typeof v === "string" && TIME_RE.test(v.trim()) ? v.trim() : undefined);
const cleanHalf = (v: unknown): DayHalf | undefined => (v === "FN" || v === "AN" ? v : undefined);

/** The person's ask, cleaned. */
export function cleanAsk(input: unknown, kind: RegularizationKind, choices: LeaveChoice[], checkIn?: string): Checked<RegularizationAsk> {
  const x = (input ?? {}) as Record<string, unknown>;
  const reason = typeof x.reason === "string" ? x.reason.trim() : "";
  if (reason.length < REASON_MIN) return { ok: false, error: "Enter a reason." };
  if (reason.length > REASON_MAX) return { ok: false, error: `Keep the reason within ${REASON_MAX} characters.` };
  if (x.type === "LEAVE") {
    const code = typeof x.leaveTypeCode === "string" ? x.leaveTypeCode : "";
    const choice = choices.find((c) => c.code === code);
    if (!choice) return { ok: false, error: "Select a leave type." };
    const half = cleanHalf(x.half);
    if (half && !choice.halfDayAllowed) return { ok: false, error: `${choice.name} can't be taken for half a day.` };
    return { ok: true, value: { type: "LEAVE", reason, leaveTypeCode: code, ...(half ? { half } : {}) } };
  }
  if (x.type !== "REASON") return { ok: false, error: "Choose Give Reason or Apply Leave." };
  const claimedCheckIn = kind === "NOT_CHECKED_IN" ? cleanTime(x.claimedCheckIn) : undefined;
  const claimedCheckOut = cleanTime(x.claimedCheckOut);
  const inTime = claimedCheckIn ?? checkIn;
  if (inTime && claimedCheckOut && claimedCheckOut <= inTime) return { ok: false, error: "The time you left must be after the check-in time." };
  return { ok: true, value: { type: "REASON", reason, ...(claimedCheckIn ? { claimedCheckIn } : {}), ...(claimedCheckOut ? { claimedCheckOut } : {}) } };
}

export interface CleanDecision {
  outcome: RegularizationOutcome;
  remarks: string;
  leaveTypeCode?: string;
  half?: DayHalf;
  checkIn?: string;
  checkOut?: string;
}

/** The approver's decision, cleaned. */
export function cleanDecision(input: unknown, choices: LeaveChoice[], recordedCheckIn?: string): Checked<CleanDecision> {
  const x = (input ?? {}) as Record<string, unknown>;
  const outcome = x.outcome;
  const remarks = typeof x.remarks === "string" ? x.remarks.trim().slice(0, REASON_MAX) : "";
  if (outcome !== "PRESENT" && outcome !== "HALF_DAY" && outcome !== "LEAVE" && outcome !== "LOP") return { ok: false, error: "Choose a decision." };
  if (outcome === "LOP" && remarks.length < REASON_MIN) return { ok: false, error: "Enter a remark for Loss of Pay." };
  const checkIn = cleanTime(x.checkIn) ?? recordedCheckIn;
  const checkOut = cleanTime(x.checkOut);
  if (checkIn && checkOut && checkOut <= checkIn) return { ok: false, error: "Check-out time must be after check-in time." };
  if (outcome === "HALF_DAY") {
    const half = cleanHalf(x.half);
    if (!half) return { ok: false, error: "Select the half worked." };
    return { ok: true, value: { outcome, remarks, half, ...(checkIn ? { checkIn } : {}), ...(checkOut ? { checkOut } : {}) } };
  }
  if (outcome === "LEAVE") {
    const code = typeof x.leaveTypeCode === "string" ? x.leaveTypeCode : "";
    const choice = choices.find((c) => c.code === code);
    if (!choice) return { ok: false, error: "Select a leave type." };
    const half = cleanHalf(x.half);
    if (half && !choice.halfDayAllowed) return { ok: false, error: `${choice.name} can't be taken for half a day.` };
    return { ok: true, value: { outcome, remarks, leaveTypeCode: code, ...(half ? { half } : {}), ...(checkIn ? { checkIn } : {}), ...(checkOut ? { checkOut } : {}) } };
  }
  return { ok: true, value: { outcome, remarks, ...(checkIn ? { checkIn } : {}), ...(checkOut ? { checkOut } : {}) } };
}

/** Days a leave decision takes from the balance. */
export const leaveDaysOf = (half?: DayHalf) => (half ? 0.5 : 1);

/** Whether the balance covers the leave (an unlimited type such as On Duty always does). */
export function balanceCovers(choice: LeaveChoice, balance: { entitled?: number; used?: number; pending?: number } | undefined, days: number): boolean {
  if (choice.unlimited) return true;
  const left = (balance?.entitled ?? 0) - (balance?.used ?? 0) - (balance?.pending ?? 0);
  return left + 1e-9 >= days;
}

/** The attendance record fields a decision writes (status + times). */
export function recordFields(d: CleanDecision, choice?: LeaveChoice): { status: string; checkIn?: string; checkOut?: string } {
  const times = { ...(d.checkIn ? { checkIn: d.checkIn } : {}), ...(d.checkOut ? { checkOut: d.checkOut } : {}) };
  switch (d.outcome) {
    case "PRESENT": return { status: "PRESENT", ...times };
    case "HALF_DAY": return { status: "HALF_DAY", ...times };
    case "LOP": return { status: "ABSENT", ...times };
    case "LEAVE":
      // A half-day leave: the other half was worked (Half Day). On Duty is a duty, not a day away.
      if (d.half) return { status: "HALF_DAY", ...times };
      return { status: choice?.code === "OD" ? "ON_DUTY" : "ON_LEAVE", ...times };
  }
}

export const OUTCOME_LABEL: Record<RegularizationOutcome, string> = {
  PRESENT: "Present", HALF_DAY: "Half Day", LEAVE: "Leave", LOP: "Loss of Pay",
};
