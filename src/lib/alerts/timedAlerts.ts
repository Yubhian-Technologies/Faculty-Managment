// Timed alerts (pure): what the 15-minute job (api/cron/attendance-not-posted -> lib/alerts/timedAlertsServer.ts) tells
// whom, worked out from what is already stored - no timetable read. Each alert has a fixed dedupe key, so a period /
// leave / day is told once however many runs see it (emitWorkflowNotification creates the notification under that key;
// a second create is a no-op, and only a new one is pushed - lib/push).
//
//  1. CLASS_STARTING_SOON           a substitute period (leave) or an adjusted / swapped class starts within 20 minutes
//                                   -> the person taking it (urgent: comes even in quiet hours).
//  2. ADJUSTMENT_NOT_ACCEPTED_SOON  an adjustment / swap the colleague has not accepted, its period within 45 minutes
//                                   -> the colleague, the one who asked, and the department's HOD (urgent).
//  3. LEAVE_PENDING_STARTS_TOMORROW a leave still waiting for a decision that starts tomorrow, told at about 4 PM
//                                   -> whoever decides it now (unit head / HOD / Principal / VP).
//  4. CHECK_OUT_REMINDER            checked in today, not checked out 15 minutes after their End Time -> the person.

export const SOON_MINUTES = 20;
export const NOT_ACCEPTED_MINUTES = 45;
/** A period that started a moment ago is still told (a run can be a few minutes late). */
export const LATE_GRACE_MINUTES = 5;
export const LEAVE_REMINDER_FROM = "16:00";
export const LEAVE_REMINDER_UNTIL = "16:45";
export const CHECK_OUT_AFTER_MINUTES = 15;
export const CHECK_OUT_WINDOW_MINUTES = 45;
/** Outside these IST hours the job tells nobody anything. */
export const ACTIVE_FROM = "07:00";
export const ACTIVE_UNTIL = "20:00";

export const toMinutes = (hhmm?: string | null): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec((hhmm ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
};

/** Does a period starting at `start` fall within [now - grace, now + ahead]? */
export function startsWithin(start: string | undefined, nowMin: number, ahead: number, grace = LATE_GRACE_MINUTES): boolean {
  const s = toMinutes(start);
  return s !== null && s >= nowMin - grace && s <= nowMin + ahead;
}

export const inWindow = (nowMin: number, from: string, until: string): boolean => {
  const f = toMinutes(from), u = toMinutes(until);
  return f !== null && u !== null && nowMin >= f && nowMin < u;
};

/** Is it time to remind someone whose End Time is `endTime` (null = no End Time set: never)? */
export function checkOutDue(endTime: string | null | undefined, nowMin: number): boolean {
  const e = toMinutes(endTime);
  if (e === null) return false;
  return nowMin >= e + CHECK_OUT_AFTER_MINUTES && nowMin < e + CHECK_OUT_AFTER_MINUTES + CHECK_OUT_WINDOW_MINUTES;
}

export interface TimedAlert {
  /** Who (facultyMembers id) - resolved to a login by the server - or a login uid directly. */
  facultyId?: string;
  uid?: string;
  type: "CLASS_STARTING_SOON" | "ADJUSTMENT_NOT_ACCEPTED_SOON" | "LEAVE_PENDING_STARTS_TOMORROW" | "CHECK_OUT_REMINDER";
  title: string;
  message: string;
  link: string;
  /** Unique per person and event: the notification's document id. */
  dedupeKey: string;
  entityType: string;
  entityId: string;
}

const periodLabel = (p: { periodNumber?: number; startTime?: string; sectionName?: string; subjectName?: string }) =>
  [p.startTime ? `${p.startTime}` : null, p.periodNumber ? `P${p.periodNumber}` : null, p.sectionName, p.subjectName].filter(Boolean).join(" · ");

// ── 1. substitute periods ──────────────────────────────────────────────────────────────────────────────────────
export interface SubstitutePeriod {
  date: string;
  timetableSlotId: string;
  periodNumber: number;
  startTime?: string;
  sectionName?: string;
  subjectName: string;
  substituteFacultyId: string;
  requesterName?: string;
  coFaculty?: boolean;
}

export function substituteAlerts(subs: SubstitutePeriod[], today: string, nowMin: number): TimedAlert[] {
  return subs
    .filter((s) => s.date === today && !s.coFaculty && s.substituteFacultyId && startsWithin(s.startTime, nowMin, SOON_MINUTES))
    .map((s) => ({
      facultyId: s.substituteFacultyId,
      type: "CLASS_STARTING_SOON" as const,
      title: `Substitute Class at ${s.startTime}`,
      message: `${periodLabel(s)}${s.requesterName ? ` - for ${s.requesterName}, who is on leave` : ""}.`,
      link: "/panel/teaching",
      dedupeKey: `timed_soon_${s.substituteFacultyId}_${today}_${s.timetableSlotId}_${s.periodNumber}`,
      entityType: "timedAlert",
      entityId: `sub_${today}_${s.timetableSlotId}`,
    }));
}

// ── 1 + 2. class adjustments / swaps ───────────────────────────────────────────────────────────────────────────
export interface AdjustmentLike {
  id: string;
  kind: "ADJUST" | "SWAP";
  date: string;
  status: string;
  requesterFacultyId: string;
  requesterName: string;
  counterpartFacultyId: string;
  counterpartName: string;
  departmentNames?: string[];
  legs: { slotId: string; periodNumber: number; startTime?: string; sectionName?: string; fromFacultyId: string; fromFacultyName: string; toFacultyId: string; toSubjectName?: string; fromSubjectName?: string }[];
}

export function adjustmentAlerts(adjs: AdjustmentLike[], today: string, nowMin: number): { alerts: TimedAlert[]; hodNeeded: { adjustmentId: string; departments: string[]; alert: Omit<TimedAlert, "facultyId" | "uid" | "dedupeKey"> & { dedupeBase: string } }[] } {
  const alerts: TimedAlert[] = [];
  const hodNeeded: ReturnType<typeof adjustmentAlerts>["hodNeeded"] = [];
  for (const a of adjs) {
    if (a.date !== today) continue;
    if (a.status === "ACCEPTED") {
      for (const leg of a.legs ?? []) {
        if (!leg.toFacultyId || !startsWithin(leg.startTime, nowMin, SOON_MINUTES)) continue;
        alerts.push({
          facultyId: leg.toFacultyId,
          type: "CLASS_STARTING_SOON",
          title: `${a.kind === "SWAP" ? "Swapped" : "Adjusted"} Class at ${leg.startTime}`,
          message: `${periodLabel({ ...leg, subjectName: leg.toSubjectName })} - taken from ${leg.fromFacultyName}.`,
          link: "/leave/adjustments",
          dedupeKey: `timed_soon_${leg.toFacultyId}_${today}_${leg.slotId}_${leg.periodNumber}`,
          entityType: "timedAlert",
          entityId: `adj_${a.id}`,
        });
      }
      continue;
    }
    if (a.status !== "PENDING") continue;
    const soon = (a.legs ?? []).filter((l) => startsWithin(l.startTime, nowMin, NOT_ACCEPTED_MINUTES));
    if (!soon.length) continue;
    const first = soon.sort((x, y) => (toMinutes(x.startTime) ?? 0) - (toMinutes(y.startTime) ?? 0))[0];
    const what = periodLabel({ ...first, subjectName: first.fromSubjectName });
    const base = { type: "ADJUSTMENT_NOT_ACCEPTED_SOON" as const, link: "/leave/adjustments", entityType: "timedAlert", entityId: `adj_${a.id}` };
    alerts.push({
      ...base, facultyId: a.counterpartFacultyId,
      title: `Accept or Decline: Class at ${first.startTime}`,
      message: `${a.requesterName} asked you to take ${what}. It starts soon and is still waiting for your answer.`,
      dedupeKey: `timed_nack_${a.counterpartFacultyId}_${a.id}`,
    });
    alerts.push({
      ...base, facultyId: a.requesterFacultyId,
      title: `Not Accepted Yet: Class at ${first.startTime}`,
      message: `${a.counterpartName} has not accepted ${what} yet. Teach it yourself or arrange someone else.`,
      dedupeKey: `timed_nack_${a.requesterFacultyId}_${a.id}`,
    });
    if (a.departmentNames?.length) {
      hodNeeded.push({
        adjustmentId: a.id, departments: a.departmentNames,
        alert: {
          ...base,
          title: `Class at ${first.startTime} Not Covered Yet`,
          message: `${a.requesterName} asked ${a.counterpartName} to take ${what}; not accepted yet.`,
          dedupeBase: `timed_nack_hod_${a.id}`,
        },
      });
    }
  }
  return { alerts, hodNeeded };
}

// ── 3. leave waiting, starts tomorrow ──────────────────────────────────────────────────────────────────────────
export type ApproverTier = "UNIT_HEAD" | "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | null;

/** Who decides a waiting leave now (the status it is at). Waiting for substitutes / Management: nobody here. */
export function approverTierOf(status: string, hasUnitRoute: boolean): ApproverTier {
  if (status === "PENDING_HOD") return hasUnitRoute ? "UNIT_HEAD" : "HOD";
  if (status === "PENDING_PRINCIPAL") return "PRINCIPAL";
  if (status === "PENDING_VICE_PRINCIPAL") return "VICE_PRINCIPAL";
  return null;
}

export function leaveReminderFor(leave: { id: string; employeeName: string; leaveTypeCode?: string; department?: string }, tomorrowDmy: string, approverUid: string, hodView: boolean): TimedAlert {
  return {
    uid: approverUid,
    type: "LEAVE_PENDING_STARTS_TOMORROW",
    title: "Leave Starts Tomorrow, Waiting for You",
    message: `${leave.employeeName}${leave.department ? ` (${leave.department})` : ""}: ${leave.leaveTypeCode ? `${leave.leaveTypeCode} ` : ""}leave from ${tomorrowDmy} is still waiting for your decision.`,
    link: hodView ? "/hod/leave-approvals" : "/principal/leave-approvals",
    dedupeKey: `timed_leave_${approverUid}_${leave.id}`,
    entityType: "timedAlert",
    entityId: `leave_${leave.id}`,
  };
}

// ── 4. check-out reminder ──────────────────────────────────────────────────────────────────────────────────────
export function checkOutReminder(uid: string, today: string, endTime: string): TimedAlert {
  return {
    uid,
    type: "CHECK_OUT_REMINDER",
    title: "Check Out Before You Leave",
    message: `You checked in today but have not checked out. The college's End Time was ${endTime}.`,
    link: "/",
    dedupeKey: `timed_checkout_${uid}_${today}`,
    entityType: "timedAlert",
    entityId: `checkout_${today}`,
  };
}
