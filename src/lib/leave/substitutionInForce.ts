import type { LeaveRequest, PeriodSubstitution } from "@/types/leave";

/** Leave still being decided: a substitute who has ACCEPTED a period of it already takes that class (marks
 *  attendance) - the class happens before the HOD / Principal may get to the request. Attendance taken stays even if
 *  the leave is later rejected. */
export const UNDECIDED_LEAVE_STATUSES = ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"] as const;

/** Whether a period substitution of a leave is in force: every one of an APPROVED leave; of a leave still being
 *  decided, or one that EXPIRED undecided, only one its substitute has ACCEPTED (that period, that date) - nobody
 *  refused it, and the substitute was counting on it. Never of a rejected or cancelled leave. Pure. */
export function substitutionInForce(r: Pick<LeaveRequest, "status" | "adjustmentRequests">, p: Pick<PeriodSubstitution, "date" | "timetableSlotId" | "substituteFacultyId">): boolean {
  if (r.status === "APPROVED") return true;
  if (r.status !== "EXPIRED" && !(UNDECIDED_LEAVE_STATUSES as readonly string[]).includes(r.status)) return false;
  return (r.adjustmentRequests ?? []).some((a) => a.kind === "SUBSTITUTE" && a.assigneeFacultyId === p.substituteFacultyId
    && (a.periods ?? []).some((x) => x.date === p.date && x.timetableSlotId === p.timetableSlotId && x.status === "ACCEPTED"));
}

/** The slots of one date that a leave STILL BEING DECIDED has already named a substitute for, whether or not that
 *  substitute has accepted yet (a refused period is not counted: the applicant must pick again). A period handed to
 *  someone else through Work Adjustments must not also be named here - two people would each think it is theirs.
 *  Only leaves still being decided: an approved leave's substitutions are all in force (substitutionInForce). Pure. */
export function slotsNamedByUndecidedLeave(
  r: Pick<LeaveRequest, "status" | "adjustmentRequests" | "periodSubstitutions">,
  date: string,
): string[] {
  if (!(UNDECIDED_LEAVE_STATUSES as readonly string[]).includes(r.status)) return [];
  const refused = (p: Pick<PeriodSubstitution, "timetableSlotId" | "substituteFacultyId">) => (r.adjustmentRequests ?? []).some((a) =>
    a.kind === "SUBSTITUTE" && a.assigneeFacultyId === p.substituteFacultyId
    && (a.periods ?? []).some((x) => x.date === date && x.timetableSlotId === p.timetableSlotId && x.status === "DECLINED"));
  return (r.periodSubstitutions ?? []).filter((p) => p.date === date && !refused(p)).map((p) => p.timetableSlotId);
}
