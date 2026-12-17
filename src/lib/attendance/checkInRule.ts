// Check-in for classes (per college, Principal / VP: colleges/{c}/settings/attendancePosting.requireCheckIn; missing =
// off, every rule below unchanged):
//   1. A faculty member marks student attendance only on a day they are PRESENT - checked in (face / phone), or
//      marked Present / Half Day by the HOD / Office (a broken phone, a forgotten check-in). Live marking today also
//      stops for classes starting after they checked out. Late Marking of an earlier day does not need presence.
//   2. Check-out (api/college/attendance/check-out) is refused while a class of today that has started is not
//      submitted and can still be marked (live, or through Late Marking once its window closed).
// Classes that are NOT asked for at check-out: a class not started yet (the early check-out rule handles those), one
// on an approved half-day leave, one covered by a permission for the whole class, one handed over (an accepted
// adjustment drops it out of the day), one that ended before they checked in (they weren't there - it stays "not
// posted" for the HOD), one that can't be marked any more (semester ended, Late Marking off) - recorded on the day.
// Pure rules; the server side is checkInRuleServer.ts.

import { partCovers, type LeaveDayPart } from "@/lib/leave/leaveDayParts";
import { permissionCoversPeriod } from "@/lib/studentAttendance/lateMark";

const toMin = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

export function cleanRequireCheckIn(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

/** The person's attendance record for a day, as far as marking classes goes. */
export interface DayPresence {
  /** Checked in, or marked Present / Half Day by the HOD / Office. */
  present: boolean;
  checkIn: string | null;
  checkOut: string | null;
}

export function presenceOf(rec: { checkIn?: unknown; checkOut?: unknown; status?: unknown } | null | undefined): DayPresence {
  const checkIn = typeof rec?.checkIn === "string" && rec.checkIn ? rec.checkIn : null;
  const checkOut = typeof rec?.checkOut === "string" && rec.checkOut ? rec.checkOut : null;
  const status = typeof rec?.status === "string" ? rec.status : "";
  // A checked-in day later closed as Absent for a missed check-out (closeMissedCheckouts) still counts: they were here.
  return { present: !!checkIn || status === "PRESENT" || status === "HALF_DAY", checkIn, checkOut };
}

export type MarkMode = "LIVE" | "OFFLINE" | "LATE";

export const CHECK_IN_REQUIRED_MESSAGE = "Check in first. Attendance for your classes opens once you have checked in today.";
export const NOT_PRESENT_THAT_DAY_MESSAGE = "You had not checked in that day, so you can't mark its classes. Ask your HOD to mark your attendance for that day, or to correct the class.";
export const ON_LEAVE_TODAY_MESSAGE = "You are on approved leave today, so you can't mark attendance. Your substitute marks your classes.";
export const CHECKED_OUT_MESSAGE = "You checked out before this class started. Ask your HOD to correct this class.";
export const CLASSES_NOT_MARKED_MESSAGE = "Mark the attendance of your classes before you check out.";

/**
 * Whether marking may go ahead (null = yes, else the reason). `present` = that day's record; `checkInNotNeeded` =
 * the person can't check in that day (a holiday for their department, a Sunday not worked) - then nothing is asked;
 * `fullLeave` = an approved whole-day leave that day.
 */
export function markRefusal(ctx: {
  mode: MarkMode;
  isToday: boolean;
  presence: DayPresence;
  checkInNotNeeded: boolean;
  fullLeave: boolean;
  period?: { startTime: string } | null;
}): { code: "CHECK_IN_REQUIRED" | "ON_LEAVE" | "CHECKED_OUT"; message: string } | null {
  const { presence: p } = ctx;
  if (!p.present) {
    if (ctx.checkInNotNeeded) return null;
    if (ctx.fullLeave) return { code: "ON_LEAVE", message: ON_LEAVE_TODAY_MESSAGE };
    // Late Marking of an EARLIER day: the college's Late Marking days decide, not that day's check-in (the session
    // records `lateMark.notCheckedIn` and the HOD is told). Today's classes still need the check-in.
    if (ctx.mode === "LATE" && !ctx.isToday) return null;
    return { code: "CHECK_IN_REQUIRED", message: ctx.isToday ? CHECK_IN_REQUIRED_MESSAGE : NOT_PRESENT_THAT_DAY_MESSAGE };
  }
  // Left for the day: a class that started after the check-out wasn't theirs to take. (Offline marks were made on
  // the phone earlier; Late Marking is for classes they had - both are judged on presence alone.)
  if (ctx.mode === "LIVE" && ctx.isToday && p.checkOut && ctx.period && toMin(ctx.period.startTime) >= toMin(p.checkOut)) {
    return { code: "CHECKED_OUT", message: CHECKED_OUT_MESSAGE };
  }
  return null;
}

export interface DayClass {
  slotId: string;
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  /** When live posting closes (college end + extra minutes). */
  closeTime: string;
  subjectName: string;
  sectionId: string;
  sectionName: string;
  department: string;
  /** An HOD / Incharge lab allocation: open all day. */
  allocated?: boolean;
  /** Semester ended / not on this semester's class days. */
  closedReason?: string | null;
  /** The session is SUBMITTED (own, or the shared lab's by a colleague). */
  done: boolean;
  /** A draft was opened and left. */
  draft?: boolean;
}

export type NotAskedWhy = "BEFORE_CHECK_IN" | "LEAVE" | "PERMISSION" | "CLOSED";

export interface ClassToMark extends Omit<DayClass, "done"> {
  /** LIVE = Mark Attendance as usual; LATE = its window closed - Mark Attendance > Missed Classes, with a reason. */
  via: "LIVE" | "LATE";
}

/** Today's classes at check-out: which still have to be marked, and which are left unposted without asking (why). */
export function classesAtCheckOut(classes: DayClass[], ctx: {
  now: string;
  checkIn: string | null;
  leavePart: LeaveDayPart | null;
  permissions: { fromTime: string; toTime: string }[];
  /** Classes the early check-out rule already handles (not ended yet, before the End Time). */
  earlySlotIds: Set<string>;
  lateMarkDays: number;
}): { toMark: ClassToMark[]; notAsked: (Omit<DayClass, "done"> & { why: NotAskedWhy })[] } {
  const now = toMin(ctx.now);
  const toMark: ClassToMark[] = [];
  const notAsked: (Omit<DayClass, "done"> & { why: NotAskedWhy })[] = [];
  for (const c of classes) {
    if (c.done) continue;
    const { done: _done, ...row } = c;
    void _done;
    const start = toMin(c.startTime);
    if (!Number.isFinite(start) || start > now) continue; // not started: not asked (early rule, if any)
    if (ctx.earlySlotIds.has(c.slotId)) continue;
    if (c.closedReason) { notAsked.push({ ...row, why: "CLOSED" }); continue; }
    if (partCovers(ctx.leavePart, c.startTime)) { notAsked.push({ ...row, why: "LEAVE" }); continue; }
    if (ctx.permissions.some((w) => permissionCoversPeriod(w, c))) { notAsked.push({ ...row, why: "PERMISSION" }); continue; }
    if (ctx.checkIn && toMin(c.endTime) <= toMin(ctx.checkIn)) { notAsked.push({ ...row, why: "BEFORE_CHECK_IN" }); continue; }
    if (c.allocated || now < toMin(c.closeTime)) { toMark.push({ ...row, via: "LIVE" }); continue; }
    if (ctx.lateMarkDays > 0) { toMark.push({ ...row, via: "LATE" }); continue; }
    notAsked.push({ ...row, why: "CLOSED" });
  }
  return { toMark, notAsked };
}

export const NOT_ASKED_LABEL: Record<NotAskedWhy, string> = {
  BEFORE_CHECK_IN: "Ended before you checked in",
  LEAVE: "On leave",
  PERMISSION: "Permission",
  CLOSED: "Can't be marked any more",
};
