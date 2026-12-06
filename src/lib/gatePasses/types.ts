// Day Scholar Gate Pass: a Day Scholar asks to leave during college hours; the HOD, class
// in-charge or mentor approves; the student shows the pass at the gate. The gate check is
// manual and outside the app, and a pass never touches attendance. Types only - no logic.

export type GatePassStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "REVOKED";
export type GatePassCapacity = "HOD" | "CLASS_INCHARGE" | "MENTOR";
export type GatePassAction = "APPROVE" | "REJECT" | "CANCEL" | "REVOKE";

export const GATE_PASS_STATUS_LABELS: Record<GatePassStatus, string> = {
  PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", REVOKED: "Revoked",
};

export const GATE_PASS_CAPACITY_LABELS: Record<GatePassCapacity, string> = {
  HOD: "HOD", CLASS_INCHARGE: "Class In-charge", MENTOR: "Mentor",
};

export interface GatePassEvent {
  action: "CREATE" | GatePassAction;
  at: string; // ISO
  actorUid: string;
  actorName: string;
  remark?: string;
}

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
  fromTime: string; // HH:MM
  toTime: string; // HH:MM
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
  serverTime: string; // ISO
};

/** Why a student can't raise a gate pass right now - shown on the page in place of the form. */
export type GatePassBlockerCode = "NOT_LINKED" | "NO_CLASS_DAY" | "AFTER_HOURS" | "ALREADY_REQUESTED" | "NO_APPROVER";
export interface GatePassBlocker { code: GatePassBlockerCode; title: string; message: string; passId?: string }
