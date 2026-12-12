// Day Scholar Gate Pass: a Day Scholar asks to leave during college hours; the HOD, class
// in-charge or mentor approves; the student shows the pass at the gate. The gate check is
// manual and outside the app. A pass is for a continuous run of the class's periods; while it is
// APPROVED those periods are locked ABSENT on the student's attendance (the bridge is
// src/lib/gatePassAttendance - this module itself never imports attendance code). Types only - no logic.

export type GatePassStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "REVOKED";
export type GatePassCapacity = "HOD" | "CLASS_INCHARGE" | "MENTOR";
export type GatePassAction = "APPROVE" | "REJECT" | "CANCEL" | "REVOKE";

export const GATE_PASS_STATUS_LABELS: Record<GatePassStatus, string> = {
  PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", REVOKED: "Revoked",
};

export const GATE_PASS_CAPACITY_LABELS: Record<GatePassCapacity, string> = {
  HOD: "HOD", CLASS_INCHARGE: "Class In-charge", MENTOR: "Counsellor",
};

export interface GatePassEvent {
  action: "CREATE" | GatePassAction;
  at: string; // ISO
  actorUid: string;
  actorName: string;
  remark?: string;
}

/** One class period the pass covers, with its clock range as it was when the pass was raised (IST "HH:MM"). */
export interface GatePassPeriod { period: number; startTime: string; endTime: string }

/** colleges/{collegeId}/gatePasses/{id}. Server-only; times are IST wall-clock "HH:MM". */
export interface GatePass {
  id: string;
  collegeId: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  rollNumber: string;
  photoUrl?: string;
  /** The department that owns the student's section - its HOD may decide. */
  department: string;
  courseName?: string;
  year: number;
  section: string;
  reason: string;
  passDate: string; // YYYY-MM-DD (IST)
  /** The first period's start and the last period's end. Passes raised before periods existed carry only these. */
  fromTime: string; // HH:MM
  toTime: string; // HH:MM
  /** The continuous periods the pass covers (absent on an older, time-only pass - those never touch attendance). */
  periods?: GatePassPeriod[];
  /** Minutes BEFORE `fromTime` (the first period's start) from which the pass already lets the student out (0 or absent = none).
   *  Asked by the student, kept or changed by whoever approves. Never touches attendance - the periods are fixed. */
  graceMinutes?: number;
  /** What the student first asked for, kept when the approver changes `graceMinutes`. */
  requestedGraceMinutes?: number;
  status: GatePassStatus;
  /** Login uids of the class in-charge and the mentor (whichever exist) - the inbox query reads this. */
  approverUids: string[];
  inchargeUid?: string;
  mentorUid?: string;
  passNumber?: string;
  decidedBy?: { uid: string; name: string; capacity: GatePassCapacity };
  decidedAt?: string; // ISO
  remark?: string;
  history: GatePassEvent[];
  version: number;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

/** The login performing an action. */
export interface ActingUser { uid: string; name: string; collegeId: string; roles: readonly string[] }

/** What the module needs to know about a student. */
export interface StudentView {
  id: string;
  uid: string;
  name: string;
  rollNumber: string;
  photoUrl?: string;
  department: string;
  secondaryDepartment?: string;
  courseName?: string;
  /** The student record's own course id - the fallback when their section can't be resolved. */
  courseId?: string;
  year: number;
  section: string;
  status: string;
  hosteller?: boolean;
  mentorUid?: string;
}

/** A pass as sent to a browser: the server works out validity so the phone's clock is never trusted. */
export type GatePassView = Omit<GatePass, "approverUids" | "inchargeUid" | "mentorUid"> & {
  isValidNow: boolean;
  isExpired: boolean;
  /** An APPROVED period pass can be withdrawn only until its first period starts. Worked out here, never by the phone. */
  canWithdraw: boolean;
  serverTime: string; // ISO
};

/** Why a student can't raise a gate pass right now - shown on the page in place of the form. */
export type GatePassBlockerCode = "NOT_LINKED" | "NO_CLASS_DAY" | "AFTER_HOURS" | "ALREADY_REQUESTED" | "NO_APPROVER" | "NO_TIMING";
export interface GatePassBlocker { code: GatePassBlockerCode; title: string; message: string; passId?: string }

/** Today's periods a student can still pick (every period of the class, each flagged when it has already started). */
export interface GatePassPeriodChoice extends GatePassPeriod { started: boolean }
