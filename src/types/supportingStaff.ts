import type { Timestamp } from "firebase/firestore";
import type { EmploymentType, FacultyStatus, TrainingEntry, AwardEntry, Religion, Caste, StaffQualification } from "./core";

// ─── Supporting Staff ───────────────────────────────────────────────────────
// NBA/AICTE-compliant profile module for non-teaching staff, parallel to the
// Teaching Faculty module (FacultyMember/FacultyProfileFields in core.ts).
// Designation is free text, per-college-type (see College.type and
// src/lib/designations/config.ts) - covers both the original Non-Technical
// roles (Office Staff/Accountant/Clerk/...) and, for Engineering/Pharmacy/
// Dental colleges, the Technical roles (Lab Assistant/Programmer/System
// Administrator/Network Engineer) migrated back in from the Faculty module.

export type SupportingStaffCategory = "NON_TECHNICAL" | "TECHNICAL";
export const STAFF_CATEGORY_LABELS: Record<SupportingStaffCategory, string> = {
  NON_TECHNICAL: "Non-Technical Staff",
  TECHNICAL: "Technical Staff",
};

// SupportingStaffMember.staffGroup - who adds the person and how their attendance is kept
// (lib/supportingStaff/staffGroup.ts, `staffGroupOf`, which also covers records saved without it).
export type StaffGroup = "DEPT" | "COLLEGE" | "ADMIN";
export const STAFF_GROUP_LABELS: Record<StaffGroup, string> = {
  DEPT: "Department",
  COLLEGE: "College",
  ADMIN: "Admin",
};

// SupportingStaffMember.employeeCategory - how the person is engaged. Exactly these two values are accepted anywhere
// it is set (Add, Edit, bulk import): no catalog, no free text. Separate from the older, no-longer-collected
// `employmentType` below, and from FacultyMember's own (longer) EmployeeCategory list in core.ts.
export type StaffEmployeeCategory = "REGULAR" | "VOUCHER";
export const STAFF_EMPLOYEE_CATEGORY_LABELS: Record<StaffEmployeeCategory, string> = {
  REGULAR: "Regular",
  VOUCHER: "Voucher",
};
export const STAFF_EMPLOYEE_CATEGORY_VALUES = Object.keys(STAFF_EMPLOYEE_CATEGORY_LABELS) as [StaffEmployeeCategory, ...StaffEmployeeCategory[]];
export const STAFF_EMPLOYEE_CATEGORY_ERROR_MESSAGE = `Employee Category must be one of ${Object.values(STAFF_EMPLOYEE_CATEGORY_LABELS).join(", ")}`;

// Free text, not a closed enum - see src/lib/designations/config.ts for the
// per-college-type lists. The original fixed codes below are what
// Engineering/Pharmacy/Dental colleges use and what every pre-existing
// SupportingStaffMember record holds - NON_TECHNICAL_STAFF_DESIGNATION_LABELS
// keeps them displaying as words.
export type NonTechnicalStaffDesignation = string;
export type SupportingStaffDesignation = string;

export const NON_TECHNICAL_STAFF_DESIGNATION_LABELS: Record<string, string> = {
  OFFICE_STAFF: "Office Staff",
  ACCOUNTANT: "Accountant",
  CLERK: "Clerk",
  ATTENDER: "Attender",
  OFFICE_ASSISTANT: "Office Assistant",
  // Migrated back in from the Faculty module's old Designation codes (see
  // core.ts's DESIGNATION_LABELS) - kept here too so a SupportingStaffMember
  // record with one of these designations displays as a word.
  LAB_ASSISTANT: "Lab Assistant",
  PROGRAMMER: "Programmer",
  SYSTEM_ADMINISTRATOR: "System Administrator",
  NETWORK_ENGINEER: "Network Engineer",
  OTHER: "Other",
};

export type NonTechnicalResponsibility =
  | "OFFICE_ADMINISTRATION" | "STUDENT_RECORDS" | "FILE_MANAGEMENT" | "ACCOUNTS"
  | "PURCHASE" | "EXAMINATION_WORK" | "ADMISSION_SUPPORT" | "DOCUMENTATION" | "OTHER";
export const NON_TECHNICAL_RESPONSIBILITY_LABELS: Record<NonTechnicalResponsibility, string> = {
  OFFICE_ADMINISTRATION: "Office Administration",
  STUDENT_RECORDS: "Student Records",
  FILE_MANAGEMENT: "File Management",
  ACCOUNTS: "Accounts",
  PURCHASE: "Purchase",
  EXAMINATION_WORK: "Examination Work",
  ADMISSION_SUPPORT: "Admission Support",
  DOCUMENTATION: "Documentation",
  OTHER: "Other",
};

export type ComputerSkill = "MS_OFFICE" | "ERP" | "EXCEL" | "EMAIL" | "DOCUMENT_MANAGEMENT" | "OTHER";
export const COMPUTER_SKILL_LABELS: Record<ComputerSkill, string> = {
  MS_OFFICE: "MS Office", ERP: "ERP", EXCEL: "Excel", EMAIL: "Email",
  DOCUMENT_MANAGEMENT: "Document Management", OTHER: "Other",
};


export interface NonTechnicalProfile {
  responsibilities: NonTechnicalResponsibility[];
  otherResponsibility?: string;
  computerSkills: ComputerSkill[];
  otherComputerSkill?: string;
  hardwareSkills?: string[]; // free-text, only captured for hardware-related designations
  typingSpeedWpm?: number;
  training: TrainingEntry[]; // ADMINISTRATIVE/ERP/OFFICE_AUTOMATION types apply here
  achievements: AwardEntry[];
}

export interface SupportingStaffProfileFields {
  qualifications: StaffQualification[];
  nonTechnicalProfile?: NonTechnicalProfile;
  otherInformation?: string;
}

export interface SupportingStaffMember {
  id: string;
  collegeId: string;
  department?: string; // optional - unlike FacultyMember.department, many roles are college-wide
  employeeId: string;
  apaarFacultyId?: string; // NBA/AICTE — APAAR Faculty ID. Mirrors FacultyMember.apaarFacultyId exactly (same key).
  // Name (as per PAN) - optional statutory-matching detail, independent of
  // legalName below. Mirrors FacultyMember.nameAsPerPan exactly (same key).
  nameAsPerPan?: string;
  email?: string;
  mobileNo?: string;
  // Extra contact numbers beyond the primary Mobile No above - each with an
  // optional freeform label (e.g. "Personal", "WhatsApp", or just whoever's
  // number it is). Mirrors FacultyMember.additionalPhoneNumbers exactly.
  additionalPhoneNumbers?: { label?: string; number: string }[];
  staffCategory: SupportingStaffCategory;
  staffGroup?: StaffGroup;
  designation: SupportingStaffDesignation;
  otherDesignationTitle?: string; // when designation === "OTHER"
  // Flat mandatory field, distinct from supportingStaffProfile.qualifications
  // (the deeper qualifications-list module) - mirrors FacultyMember.highestQualification (same key).
  highestQualification?: string;
  // Computed server-side from joiningDate (see experienceBreakdown in
  // src/lib/faculty/experienceCalc.ts), same as FacultyMember.totalYearsOfExperience -
  // never taken from client input.
  totalYearsOfExperience: number;
  joiningDate: Timestamp;
  // Regular | Voucher. Required on Add; records created before it existed have none until someone sets it on Edit.
  // Office-managed: the staff member can't change it themselves (SELF_LOCKED_STAFF_FIELDS).
  employeeCategory?: StaffEmployeeCategory;
  // Optional - no longer collected via Add/Edit or CSV import (the college's
  // own Employee Category catalog was retired; only Designation remains).
  employmentType?: EmploymentType; // reused from core.ts
  status: FacultyStatus;          // reused from core.ts (INTERVIEW_DONE simply unused here)
  userUid?: string;
  profilePhotoUrl?: string;
  collegeEmail: string; // login username

  // Personal/statutory fields - same shape as FacultyMember's own block, built
  // via the shared buildPersonalDetailsUpdate() helper server-side.
  gender?: "Male" | "Female" | "Other";
  dateOfBirth?: Timestamp;
  legalName?: string;
  nameAsPerAadhar?: string;
  fatherName?: string;
  motherName?: string;
  religion?: Religion;
  caste?: Caste;
  subCaste?: string;
  aadharNo?: string;
  panNo?: string;
  passportNo?: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  bankName?: string;
  bankBranch?: string;
  bankOtherDetails?: string;
  emergencyContactName?: string;
  emergencyContactRelation?: string; // relation of the emergency contact to this person
  emergencyContactMobileNo?: string;
  // No ratification field - Ratification is a Teaching Faculty-only concept
  // (see FacultyMember), never applicable to Supporting Staff.
  maritalStatus?: "Single" | "Married";
  spouseName?: string;
  numberOfChildren?: number;
  temporaryAddress?: string;
  permanentAddressSameAsTemporary?: boolean;
  permanentAddress?: string;
  bloodGroup?: string;
  motherTongue?: string;
  languagesKnown?: string[];
  // Height as "<feet>.<inches>" - e.g. "5.7" = 5 ft 7 in (see FacultyMember's
  // own `height` field in types/core.ts for the full format note).
  height?: string;
  weightKg?: number;
  pfNumber?: string; // Provident Fund number
  uanNumber?: string; // Universal Account Number (EPFO) - shown right after PF Number
  esiNumber?: string; // ESI number

  supportingStaffProfile?: SupportingStaffProfileFields;

  joiningLetterUrl?: string;
  appointmentLetterUrl?: string;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// GET list response shape - mirrors FacultyMember list items (no accessLevel
// tagging needed here since Supporting Staff has no sub-department concept).
export type SupportingStaffListItem = SupportingStaffMember;
