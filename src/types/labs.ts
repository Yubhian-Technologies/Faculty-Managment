// Labs: a department's laboratories, who looks after each one, and (through TimetableSlot.labId) which
// practical periods use it. Design notes: .claude/rules/labs.md

/** A person who can hold a lab role. Faculty and Supporting Staff live in different collections. */
export type LabPersonType = "FACULTY" | "SUPPORTING_STAFF";

/**
 * One role a department defines for its labs (default: Lab In-charge, Lab Programmer). `key` is the stable id a
 * lab's assignments point at, so a role can be renamed without losing who holds it.
 */
export interface LabRoleDefinition {
  key: string;
  label: string;
  /** Which kind of person this role is offered to. "ANY" lists faculty and supporting staff together. */
  allows: LabPersonType | "ANY";
}

/** colleges/{collegeId}/labRoleSettings/{departmentId}: the roles one department uses. Absent = the defaults. */
export interface LabRoleSettings {
  departmentId: string;
  department: string;
  roles: LabRoleDefinition[];
  updatedAt?: unknown;
  updatedBy?: string;
}

/** One person holding one role in one lab. Several people may hold the same role (e.g. two in-charges). */
export interface LabStaffAssignment {
  roleKey: string;
  /** Copy of the role's label at save time, so a lab still reads right if the role is later deleted. */
  roleLabel: string;
  personType: LabPersonType;
  /** facultyMembers / supportingStaff document id. */
  personId: string;
  /** Copy of the person's display name (the list view shows it without a second read). */
  personName: string;
}

/** colleges/{collegeId}/labs/{labId} */
export interface Lab {
  id: string;
  collegeId: string;
  /** Free text, e.g. "Data Analytics Lab". Unique per department (case-insensitive). */
  name: string;
  /** Room / location code printed in timetables, e.g. "C-307". Optional. */
  roomCode?: string;
  /** Owning department (name; the same key TimetableSlot.department uses) and its id. */
  department: string;
  departmentId: string | null;
  /** Other departments that may book this lab. The owner is not repeated here. */
  sharedWith: string[];
  /**
   * Owner + sharedWith, kept in step by the server on every write. ONE `array-contains-any` query on this field
   * answers "which labs may this department use", with no second query for shared labs.
   */
  visibleTo: string[];
  /** How many students a batch in this lab can seat. Optional, informational. */
  capacity?: number;
  staff: LabStaffAssignment[];
  isActive: boolean;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
  updatedBy?: string;
}

/** One period of one day in a lab's weekly view. */
export interface LabOccupancyEntry {
  slotId: string;
  day: string;
  periodNumber: number;
  /** Clock time of the period in its own course-year's timing, "HH:MM-HH:MM" ("" when no timing is configured). */
  time: string;
  /** Minutes since midnight; null when the period's clock time could not be resolved. */
  startMinutes: number | null;
  endMinutes: number | null;
  courseId: string;
  year: number;
  sectionId: string;
  sectionName: string;
  department: string;
  subjectName: string;
  facultyName: string;
  labBatch?: string;
}

/** A lab and everything booked in it this week, as GET /api/college/labs/schedule returns it. */
export interface LabWeekSchedule {
  lab: Pick<Lab, "id" | "name" | "roomCode" | "department" | "sharedWith" | "staff" | "isActive">;
  entries: LabOccupancyEntry[];
  /** Pairs of entries (by slot id) that hold the same lab at overlapping clock times. */
  clashes: { slotIds: [string, string]; day: string }[];
}

/** A band of the day the lab is free, "Mon 10:40-12:30". Built from the college's own period clock. */
export interface LabFreeWindow {
  day: string;
  start: number;
  end: number;
}

export const DEFAULT_LAB_ROLES: readonly LabRoleDefinition[] = [
  { key: "incharge", label: "Lab In-charge", allows: "FACULTY" },
  { key: "programmer", label: "Lab Programmer", allows: "SUPPORTING_STAFF" },
];

export const MAX_LAB_ROLES = 12;
export const MAX_LAB_NAME_LENGTH = 80;
export const MAX_LAB_STAFF = 30;
