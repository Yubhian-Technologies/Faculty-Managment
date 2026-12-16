import type { Timestamp } from "firebase/firestore";

export interface SportsGame {
  id: string;
  locationId: string;
  name: string;
  code?: string;
  description?: string;
  /** Colleges in this location participating in this game. */
  collegeIds: string[];
  collegeNames: Record<string, string>;
  isActive: boolean;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SpecialDepartment {
  id: string;
  collegeId: string;
  name: string;
  code: string;
  description?: string;
  isActive: boolean;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SpecialFacultyMember {
  id: string;
  collegeId: string;
  userUid: string;
  employeeId?: string;
  name: string;
  email: string;
  mobileNo?: string;
  designation?: string;
  departmentId: string;
  departmentName: string;
  status: "ACTIVE" | "INACTIVE";
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SportsCoachAssignment {
  id: string;
  locationId: string;
  gameId: string;
  gameName: string;
  collegeId: string;
  collegeName: string;
  facultyId: string;
  userUid: string;
  facultyName: string;
  departmentId: string;
  departmentName: string;
  assignedByUid: string;
  assignedAt: Timestamp | string;
}

export interface SportsSession {
  id: string;
  locationId: string;
  gameId: string;
  gameName: string;
  /** e.g. "Morning", "Evening" */
  name: string;
  /** 24h "HH:MM" */
  startTime: string;
  /** 24h "HH:MM" */
  endTime: string;
  /** 0=Sun..6=Sat */
  daysOfWeek: number[];
  createdByUid: string;
  createdByName: string;
  isActive: boolean;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SportsEnrollment {
  id: string;
  locationId: string;
  gameId: string;
  gameName: string;
  sessionId: string;
  sessionName: string;
  collegeId: string;
  collegeName: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  department: string;
  year: number;
  sectionId: string;
  sectionName: string;
  mobileNo?: string;
  addedByUid: string;
  addedByName: string;
  isActive: boolean;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SportsAttendanceEntry {
  enrollmentId: string;
  studentId: string;
  collegeId: string;
  collegeName: string;
  rollNumber: string;
  studentName: string;
  sectionName: string;
  status: "PRESENT" | "ABSENT";
}

export interface SportsAttendanceRecord {
  id: string;
  locationId: string;
  gameId: string;
  gameName: string;
  sessionId: string;
  sessionName: string;
  date: string;
  markedByUid: string;
  markedByName: string;
  entries: SportsAttendanceEntry[];
  presentCount: number;
  totalStudents: number;
  notes?: string;
  updatedAt: Timestamp | string;
}

export type SportsApprovalStatus = "PENDING_VP" | "PENDING_CLASS_TEACHER" | "APPROVED" | "REJECTED";
export type SportsBudgetStatus = "PENDING_VP" | "APPROVED" | "REJECTED";

export interface SportsEventBudget {
  studentsAffording: { amount: number; remarks?: string };
  collegeAffording: { amount: number; remarks?: string };
  totalAmount: number;
}

export interface SportsEvent {
  id: string;
  locationId: string;
  gameId: string;
  gameName: string;
  title: string;
  venue?: string;
  description?: string;
  fromDate: string;
  toDate: string;
  createdByUid: string;
  createdByName: string;
  createdByCollegeId: string;
  createdByCollegeName: string;
  budget: SportsEventBudget;
  budgetApproval: {
    collegeId: string;
    status: SportsBudgetStatus;
    decidedByUid?: string;
    decidedByName?: string;
    decidedAt?: string;
    remarks?: string;
  };
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface SportsEventParticipant {
  id: string;
  locationId: string;
  eventId: string;
  eventTitle: string;
  gameId: string;
  gameName: string;
  fromDate: string;
  toDate: string;
  venue?: string;
  collegeId: string;
  collegeName: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  department: string;
  year: number;
  sectionId: string;
  sectionName: string;
  classTeacherId?: string;
  classTeacherUid?: string;
  classTeacherName?: string;
  status: SportsApprovalStatus;
  vpDecision?: { status: "APPROVED" | "REJECTED"; byUid: string; byName: string; at: string; remarks?: string };
  classTeacherDecision?: { status: "APPROVED" | "REJECTED"; byUid: string; byName: string; at: string; remarks?: string };
  onDutyApplied?: boolean;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

