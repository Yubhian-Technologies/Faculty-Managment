import { HALF_DAY_SPLIT, leavePartOn, type LeaveDayPart, type LeaveSpan } from "@/lib/leave/leaveDayParts";

// The Faculty Attendance Register: the college's printed register book (Sl. No, Name, Designation, an FN and an AN
// line per person, a box per day 1-31, Remarks) filled from the app. Pure rules; registerServer.ts loads the data,
// registerPdf.ts draws it.
//
// One mark per half day:
//   P  present            L  present, checked in late (forenoon only)     LOP  Loss of Pay, decided by the HOD
//   H  holiday / Sunday   OD on duty                                       HD half day, which half not recorded
//   CL, SL, SCL, EL, SH ... the approved leave's own code ("OL" = Other leave) on the half it covers
//   blank = nothing recorded, or a missing punch still waiting for a reason / leave and the HOD (Not Checked In /
//   Not Checked Out - lib/attendance/pendingDay.ts), or a half not worked (checked in from 1 PM / out before 1 PM).
// Faculty are never marked Absent: the register has only present, leave and Loss of Pay (the HOD's decision).
// A half-day leave fills only its half; the other half reads from the day's attendance.

export type RegisterMark = "" | "P" | "L" | "LOP" | "H" | "OD" | "HD" | string;

export interface RegisterDayInput {
  status: string; // AttendanceRecord status, "" when there is no record
  checkIn?: string;
  checkOut?: string;
  late: boolean;
}

export interface RegisterLeave extends LeaveSpan {
  code: string; // "CL", "SL" ... or "OL"
}

export const REGISTER_LEGEND: [string, string][] = [
  ["P", "Present"], ["L", "Late"], ["H", "Holiday"], ["OD", "On Duty"], ["HD", "Half Day"],
  ["CL / SL / ...", "Leave (its own code; OL = Other)"], ["LOP", "Loss of Pay (decided by the HOD)"], ["Blank", "Not recorded, or waiting for the HOD"],
];

/** The leave that covers each half of `date`, if any (a full-day leave covers both). */
export function leaveHalves(leaves: RegisterLeave[], date: string): { fn: string; an: string } {
  let fn = "", an = "";
  for (const l of leaves) {
    const part: LeaveDayPart | null = leavePartOn(l, date);
    if (!part) continue;
    if ((part === "FULL" || part === "FN") && !fn) fn = l.code;
    if ((part === "FULL" || part === "AN") && !an) an = l.code;
  }
  return { fn, an };
}

/** The FN and AN marks of one day. */
export function registerMarks(day: RegisterDayInput | undefined, leave: { fn: string; an: string }): { fn: RegisterMark; an: RegisterMark } {
  const status = day?.status ?? "";
  if (status === "HOLIDAY" || status === "WEEKEND") return { fn: "H", an: "H" };
  if (status === "ON_DUTY") return { fn: leave.fn || "OD", an: leave.an || "OD" };

  let fn: RegisterMark = "", an: RegisterMark = "";
  const inTime = day?.checkIn ?? "", outTime = day?.checkOut ?? "";
  switch (status) {
    case "PRESENT":
      // Checked in from 1 PM = forenoon not worked; checked out before 1 PM = afternoon not worked: left blank.
      fn = inTime && inTime >= HALF_DAY_SPLIT ? "" : day?.late ? "L" : "P";
      an = outTime && outTime < HALF_DAY_SPLIT ? "" : "P";
      break;
    case "HALF_DAY":
      if (inTime && inTime >= HALF_DAY_SPLIT) { fn = ""; an = "P"; }
      else if (outTime && outTime < HALF_DAY_SPLIT) { fn = day?.late ? "L" : "P"; an = ""; }
      else if (leave.fn && !leave.an) { an = "P"; }
      else if (leave.an && !leave.fn) { fn = day?.late ? "L" : "P"; }
      else { fn = "HD"; an = "HD"; }
      break;
    case "ABSENT":
      // Stored only for a Loss of Pay decision (regularization) or a hand mark: printed as the leave it is.
      fn = "LOP"; an = "LOP";
      break;
    case "NOT_CHECKED_OUT":
      // Here in the forenoon (the check-in is kept); the rest waits for the HOD.
      fn = inTime && inTime >= HALF_DAY_SPLIT ? "" : inTime ? (day?.late ? "L" : "P") : "";
      break;
    case "NOT_CHECKED_IN":
      break; // waiting for the HOD: blank
    case "ON_LEAVE":
      fn = "LV"; an = "LV"; // replaced by the leave's code just below when the leave is found
      break;
    default:
      break; // NOT_MARKED, NOT_REGISTERED, no record: left blank
  }
  // An approved leave names the half it covers - but never a day nothing was recorded on (a day still to come).
  if (status) {
    if (leave.fn) fn = leave.fn;
    if (leave.an) an = leave.an;
  }
  return { fn, an };
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** "P 20, CL 1.5, LOP 1, Late 2, Waiting 1" - days per mark (each half = 0.5); L is also counted as present, and listed as
 *  late arrivals; `waitingDays` = Not Checked In / Out days still with the HOD (their boxes are blank). */
export function registerRemarks(fn: RegisterMark[], an: RegisterMark[], waitingDays = 0): string {
  const halves = new Map<string, number>();
  let late = 0;
  for (const m of [...fn, ...an]) {
    if (!m || m === "H") continue;
    if (m === "L") late++;
    const key = m === "L" ? "P" : m;
    halves.set(key, (halves.get(key) ?? 0) + 1);
  }
  const order = ["P", "OD", "HD"];
  const keys = Array.from(halves.keys()).sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    const rank = (k: string, i: number) => (k === "LOP" ? 100 : i < 0 ? 99 : i);
    return rank(a, ia) - rank(b, ib) || a.localeCompare(b);
  });
  const parts = keys.map((k) => `${k} ${num(halves.get(k)! / 2)}`);
  if (late) parts.push(`Late ${late}`);
  if (waitingDays) parts.push(`Waiting ${waitingDays}`);
  return parts.join(", ");
}

export interface RegisterPerson {
  uid: string;
  name: string;
  designation: string;
  role: string;
  fn: RegisterMark[]; // index 0 = day 1
  an: RegisterMark[];
  remarks: string;
}
export interface RegisterDepartment { name: string; people: RegisterPerson[] }
export interface AttendanceRegister {
  year: number;
  month: number;
  days: number; // days in the month
  departments: RegisterDepartment[];
  notes: string[];
}
