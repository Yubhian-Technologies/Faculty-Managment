// Functional Units (Admission Hub, Vishnu Tech Hub, ...): campus-wide work units whose members are faculty (and, in a
// sub-unit, students) lent from the colleges of a location. See lib/functionalUnits/ and the CLAUDE.md section.
//
// Storage (all server-only):
//   locations/{l}/functionalUnits/{unitId}                        - the unit (top unit or one level of sub-unit)
//   locations/{l}/functionalUnitMembers/{unitId}__{c}__{F|S}_{id} - one per membership (kept, `active: false`, when removed)
//   colleges/{c}/unitMemberRequests/{id}                          - adding a member / naming a head: HOD (-> Principal / VP)
//   colleges/{c}/functionalUnitOf/{personKey}                     - per person: the unit they are in now + a pending request
//     personKey = the login uid for faculty, `S_{studentId}` for a student

import type { AttendanceTimings } from "@/lib/attendance/attendanceTimings";
import type { CampusLocation } from "@/lib/attendance/geofence";

/** SUPPORTING = a Supporting Staff member (record in `supportingStaff`, login role COLLEGE_STAFF). */
export type UnitMemberKind = "FACULTY" | "SUPPORTING" | "STUDENT";

/** Who a membership / request is about - a faculty member, supporting staff member or student of one college of the location. */
export interface UnitPerson {
  kind: UnitMemberKind;
  collegeId: string;
  collegeName: string;
  /** facultyMembers / supportingStaff / students document id. */
  recordId: string;
  /** The login uid; always set for faculty and supporting staff (they need a login to apply for leave / check in), optional for a student. */
  uid?: string;
  name: string;
  department: string;
  employeeId?: string;
  rollNumber?: string;
  year?: number;
  section?: string;
}

export interface UnitHead {
  /** Missing = faculty. */
  kind?: "SUPPORTING";
  collegeId: string;
  collegeName: string;
  uid: string;
  /** The head's record id (facultyMembers, or supportingStaff when `kind` says so). */
  facultyId: string;
  name: string;
  department: string;
}

export interface FunctionalUnit {
  id: string;
  locationId: string;
  name: string;
  code: string;
  /** null = a top unit (Administration creates it); set = a sub-unit (the unit head creates it). One level only. */
  parentId: string | null;
  parentName?: string;
  head: UnitHead | null;
  /** A head named but not yet approved (HOD, then Principal / VP of the head's college). */
  pendingHead?: { requestId: string; name: string; collegeName: string } | null;
  active: boolean;
  /**
   * Set = a COLLEGE unit (Exam Cell, Library, R&D ...): made by that college's Principal / VP / College Admin, its people
   * come from that college only, and a faculty member's release by their HOD is final. Unset = a campus unit
   * (Administration). A sub-unit carries its parent's.
   */
  collegeId?: string;
  /** A college unit tied to an office seat (roleSeats): the seat's holder is the head, and follows Role Assignments. */
  seatId?: string;
  seatLabel?: string;
  /** This campus unit keeps the song list events pick from (Radio Vishnu); one per campus. */
  songDesk?: boolean;
  /** The `department` name its supporting staff are filed under (e.g. "Exam Cell"); they were added when the unit was made. */
  staffUnit?: string;
  /** Top units only; a sub-unit works to its parent's. Used by check-in from Phase 3. */
  timings?: AttendanceTimings | null;
  campusLocation?: CampusLocation | null;
  createdAt: unknown;
  createdBy: { uid: string; name: string };
  updatedAt: unknown;
  version: number;
}

export interface UnitMember {
  id: string;
  locationId: string;
  unitId: string;
  unitName: string;
  person: UnitPerson;
  /** The approved request that made them a member. */
  requestId: string;
  from: string; // YYYY-MM-DD (IST)
  active: boolean;
  removedAt?: unknown;
  removedBy?: { uid: string; name: string };
}

export type UnitRequestPurpose = "MEMBER" | "HEAD";
export type UnitRequestStatus = "PENDING_HOD" | "PENDING_PRINCIPAL" | "APPROVED" | "REJECTED" | "CANCELLED";

export interface UnitRequestStep {
  action: "REQUESTED" | "HOD_APPROVED" | "APPROVED" | "REJECTED" | "CANCELLED";
  byUid: string;
  byName: string;
  byRole: string;
  at: unknown;
  remarks?: string;
}

export interface UnitMemberRequest {
  id: string;
  /** The PERSON's college - where their HOD and Principal decide it. */
  collegeId: string;
  locationId: string;
  unitId: string;
  unitName: string;
  parentUnitName?: string;
  purpose: UnitRequestPurpose;
  person: UnitPerson;
  /** The department whose HOD decides: the faculty member's own; for a student, the HOD who answers for their year. */
  hodDepartment: string;
  /** A college unit's request: the HOD's approval is final (no Principal step). */
  collegeUnit?: boolean;
  /** For a student: what decides their HOD (a shared 1st year goes to the managing department). */
  studentScope?: { sectionDepartment: string; year: number; courseId?: string };
  status: UnitRequestStatus;
  requestedBy: { uid: string; name: string; collegeId?: string; as: "ADMINISTRATION" | "UNIT_HEAD" | "PRINCIPAL" };
  history: UnitRequestStep[];
  createdAt: unknown;
  updatedAt: unknown;
  version: number;
}

/** colleges/{c}/functionalUnitOf/{personKey}: at most ONE unit now, and at most one request waiting. */
export interface UnitMembership {
  personKey: string;
  locationId: string;
  active?: {
    unitId: string;
    unitName: string;
    parentId: string | null;
    role: "MEMBER" | "HEAD";
    memberId?: string;
    since: string;
  } | null;
  pending?: { requestId: string; unitId: string; unitName: string; purpose: UnitRequestPurpose } | null;
}

/**
 * On a leave / permission request of a unit member (leaveRequests, permissionRequests in THEIR college): the request is
 * at the HOD tier (PENDING_HOD) but the unit head decides it, not the HOD. Fixed when applied (lib/functionalUnits/leaveRoute.ts).
 */
export interface UnitRoute {
  /** An office unit's route (lib/officeUnits), not a Functional Unit's: `locationId` is "". */
  office?: "UNIT_HEAD" | "COLLEGE_OFFICE" | "PERSON";
  locationId: string;
  /** The unit the person is in. */
  unitId: string;
  unitName: string;
  /** The unit whose head decides: their own unit, or the main unit (a sub-unit head, or a sub-unit with no head). */
  approverUnitId: string;
  approverUnitName: string;
  headUid: string;
  headCollegeId: string;
  headName: string;
}

// ---------- Unit Permission: students working at the unit during class periods ----------

/** A student given the Unit Permission, as they were when it was given. Key = `${collegeId}__${studentId}`. */
export interface UnitWorkStudent {
  key: string;
  collegeId: string;
  collegeName: string;
  studentId: string;
  name: string;
  rollNumber: string;
  department: string;
  year: number;
  section: string;
}

export type UnitWorkMark = "PRESENT" | "ABSENT";

/**
 * locations/{l}/unitWork/{id}: students of a (sub-)unit working there on one date during class periods. Their class
 * periods show "Unit Permission" and count ABSENT until the unit marks them PRESENT here (lib/functionalUnits/unitWork.ts).
 */
export interface UnitWork {
  id: string;
  locationId: string;
  unitId: string;
  unitName: string;
  date: string; // YYYY-MM-DD (IST)
  periods: "ALL" | number[];
  reason: string;
  students: UnitWorkStudent[];
  /** The unit's attendance (by student key); a student not in it is not marked yet (= absent in class). */
  marks: Record<string, UnitWorkMark>;
  markedBy?: { uid: string; name: string; at: unknown };
  status: "ACTIVE" | "CANCELLED";
  createdBy: { uid: string; name: string; collegeId?: string };
  createdAt: unknown;
  updatedAt: unknown;
  version: number;
  history: { action: "GIVEN" | "MARKED" | "CANCELLED"; byUid: string; byName: string; at: unknown; detail?: string }[];
}
