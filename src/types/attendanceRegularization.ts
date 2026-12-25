import type { UnitRoute } from "./functionalUnit";

// A pending attendance day (Not Checked In / Not Checked Out - lib/attendance/pendingDay.ts) put right: the person
// gives a reason or asks for a leave, and the approver (HOD, Principal / VP, or the unit head) decides Present, Half
// Day, a leave, or Loss of Pay. One per person per day: colleges/{c}/attendanceRegularizations/{uid}_{YYYY-MM-DD}.

export type RegularizationKind = "NOT_CHECKED_IN" | "NOT_CHECKED_OUT";
export type RegularizationStatus = "PENDING" | "DECIDED" | "RETURNED" | "WITHDRAWN";
export type RegularizationOutcome = "PRESENT" | "HALF_DAY" | "LEAVE" | "LOP";
/** Who decides: the department's HOD, the Principal / VP (an HOD, VP or office head), the College Office (Office-Only
 *  faculty, staff of no known unit), an office head (their staff), or a Functional Unit head (UNIT_HEAD, `unitRoute`). */
export type RegularizationApprover = "HOD" | "PRINCIPAL" | "COLLEGE_OFFICE" | "EXAM_CELL" | "LIBRARY" | "T_AND_P" | "UNIT_HEAD";
export type DayHalf = "FN" | "AN";

export interface RegularizationAsk {
  type: "REASON" | "LEAVE";
  reason: string;
  /** LEAVE: the leave type asked for ("CL", "SL", "OD" ...); `half` = only that half of the day. */
  leaveTypeCode?: string;
  half?: DayHalf;
  /** REASON: the times the person says they came / left ("HH:MM"), for the approver to accept or change. */
  claimedCheckIn?: string;
  claimedCheckOut?: string;
}

export interface RegularizationDecision {
  outcome: RegularizationOutcome;
  leaveTypeCode?: string;
  /** HALF_DAY: the half worked. LEAVE: the half the leave covers (absent = the whole day). */
  half?: DayHalf;
  checkIn?: string;
  checkOut?: string;
  remarks: string;
  leaveRequestId?: string;
  byUid: string;
  byName: string;
  byRole: string;
  at: string; // ISO
}

export interface RegularizationHistoryEntry {
  action: "SENT" | "RETURNED" | "WITHDRAWN" | "DECIDED";
  byUid: string;
  byName: string;
  at: string;
  note?: string;
}

export interface AttendanceRegularization {
  id: string;
  uid: string;
  name: string;
  department: string;
  role: string;
  date: string; // YYYY-MM-DD
  kind: RegularizationKind;
  /** The check-in already recorded (Not Checked Out). */
  checkIn?: string;
  approver: RegularizationApprover;
  /** Office-Only Faculty (lib/faculty/officeOnly.ts): the College Office or the Principal / VP decide. */
  officeOnly?: boolean;
  /** A Functional Unit member's: the unit head decides (approver UNIT_HEAD; lib/functionalUnits/leaveRoute.ts). */
  unitRoute?: UnitRoute;
  /** Sent at check-in (the reason step for days not checked out), or an older Forgot Check-Out request read as one. */
  via?: "CHECK_IN" | "FORGOT_CHECK_OUT";
  /** Absent when the approver decided a day nobody sent anything for. */
  ask?: RegularizationAsk;
  status: RegularizationStatus;
  decision?: RegularizationDecision;
  returnRemarks?: string;
  history: RegularizationHistoryEntry[];
  version: number;
  createdAt: string;
  updatedAt: string;
}
