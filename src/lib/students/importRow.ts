// Shared student-roster row validation/mapping, used by both the single-section
// JSON import (college/students/import) and the multi-section bulk roster
// upload (college/students/import-excel) so the roll-number/status rules and
// document shape stay in exactly one place.

import { admissionTypeOf } from "./admissionType";
import { lateralEntryBatch } from "@/lib/college/academicSession";
import { ADMISSION_SHEET_TEXT_KEYS } from "@/lib/students/rosterFields";
import type { Section, StudentStatus } from "@/types";

export interface StudentImportRow extends Partial<Record<(typeof ADMISSION_SHEET_TEXT_KEYS)[number], string>> {
  // Optional: the Office often enrols students before Regd. Nos exist (stored as "" until one is set).
  rollNumber?: string;
  name: string;
  studentType?: string;
  status?: string;
  gender?: string;
  dateOfBirth?: string;
  fatherName?: string;
  fatherContactNo?: string;
  motherName?: string;
  motherContactNo?: string;
  guardianName?: string;
  guardianContact?: string;
  email?: string;
  // View-only department (e.g. a 1st-year's registered core branch while
  // primarily enrolled under Basic Science) - only meaningfully populated by
  // the multi-department bulk import (students/import-excel); validated
  // there against real department names before reaching this helper.
  secondaryDepartment?: string;
  // ─── Admission-detail fields ────────────────────────────────────────────
  // All optional; see the matching fields on StudentRecord (src/types/core.ts)
  // for what each one means. "Branch" in the source sheet is still an alias of
  // the department column; "Course" is its own column now (the roster template
  // carries both). By the time a row reaches buildStudentDoc, `course` has
  // already been resolved (by import-excel/route.ts, same name-or-code
  // matching as Department) to the canonical name of one of the row's
  // department's own courses - never raw/unvalidated text. Photo is not
  // collected via CSV.
  course?: string;
  dateOfAdmission?: string;
  dateOfJoining?: string;
  admissionNo?: string;
  hallTicketNo?: string;
  admissionType?: string;
  entranceType?: string;
  entranceRank?: string;
  jeeRank?: string;
  jeePercentage?: string;
  scholarship?: string;
  caste?: string;
  subCaste?: string;
  religion?: string;
  nationality?: string;
  motherTongue?: string;
  bloodGroup?: string;
  mobileNo?: string;
  landLineNo?: string;
  aadharNo?: string;
  rationCardNo?: string;
  bankAccountNo?: string;
  bankName?: string;
  ifscCode?: string;
  lastAttendedInstitution?: string;
  distanceFromResidenceKm?: string;
  hosteller?: string;
  physicallyHandicapped?: string;
  handicappedType?: string;
  identificationMarks?: string;
  temporaryAddress?: string;
  permanentAddressSameAsTemporary?: string;
  permanentAddress?: string;
  state?: string;
  district?: string;
  studiedOutsideAP?: string;
  studiedOutsideAPDetails?: string;
  familyIdLinkedOtherState?: string;
  familyIdLinkedOtherStateDetails?: string;
  parentsWorkingOutside?: string;
  parentsWorkingOutsideDetails?: string;
  remarks?: string;
}

export function parseStudentStatus(v: string | undefined): StudentStatus {
  return v?.trim().toUpperCase().startsWith("DET") ? "DETAINED" : "REGULAR";
}

// "Yes"/"No" (any case, or "Y"/"N") radio-button columns - undefined (not
// "false") when the cell is blank, so an omitted column doesn't overwrite a
// value set some other way.
function parseYesNo(v: string | undefined): boolean | undefined {
  const t = v?.trim().toUpperCase();
  if (!t) return undefined;
  if (t === "YES" || t === "Y" || t === "TRUE") return true;
  if (t === "NO" || t === "N" || t === "FALSE") return false;
  return undefined;
}

// Distance is the only free-form numeric field that's meaningfully
// fractional (e.g. "5.5" km).
function parseNumberOrUndefined(v: string | undefined): number | undefined {
  const t = v?.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function parseHandicappedType(v: string | undefined): "H" | "V" | "O" | undefined {
  const t = v?.trim().toUpperCase();
  return t === "H" || t === "V" || t === "O" ? t : undefined;
}

export function buildStudentDoc(
  // `courseId` is optional here (unlike Section's own, required field) - a
  // synthetic "unassigned" placeholder (no real Section doc yet) may not have
  // one to give (course wasn't specified on the row). A real Section always
  // has one, and callers passing one through should always include it - see
  // StudentRecord.courseId's doc-comment for why this can no longer be
  // treated as optional busywork once a student is genuinely placed.
  section: Pick<Section, "collegeId" | "department" | "name" | "year" | "regulation"> & { courseId?: string; batch?: string },
  row: StudentImportRow,
  now: Date
): Record<string, unknown> {
  // A Lateral row joining directly into this real section gets its OWN batch
  // (see lateralEntryBatch) instead of mirroring the section's - everyone
  // else (including an unset studentType) just mirrors it, same as before.
  const isLateral = row.studentType?.trim().toUpperCase() === "LATERAL";
  const batch = section.batch
    ? (isLateral ? lateralEntryBatch(section.batch) ?? section.batch : section.batch)
    : undefined;
  return {
    collegeId: section.collegeId,
    department: section.department,
    section: section.name,
    year: section.year,
    // One-time snapshot of the section's CURRENT regulation, taken because
    // this row is being placed directly into a real section - see
    // Section.regulation's doc-comment. Absent for the unassigned-student
    // creation path (a synthetic section with no regulation of its own is
    // passed there), left for a later distribute/distribute-cohort call to
    // fill in once an actual section is picked.
    ...(section.regulation ? { regulation: section.regulation } : {}),
    // One-time snapshot of this student's own batch - see
    // StudentRecord.batch's doc-comment. Same absent-until-placed rule as
    // regulation above.
    ...(batch ? { batch } : {}),
    ...(section.courseId ? { courseId: section.courseId } : {}),
    rollNumber: (row.rollNumber ?? "").trim(),
    // Case-insensitive roll key for the uniqueness check and the login lookup - only when there is a roll.
    ...((row.rollNumber ?? "").trim() ? { rollNumberUpper: (row.rollNumber ?? "").trim().toUpperCase() } : {}),
    name: row.name.trim(),
    ...(row.studentType?.trim() ? { studentType: row.studentType.trim() } : {}),
    status: parseStudentStatus(row.status),
    ...(row.gender?.trim() ? { gender: row.gender.trim() } : {}),
    ...(row.dateOfBirth?.trim() ? { dateOfBirth: row.dateOfBirth.trim() } : {}),
    ...(row.fatherName?.trim() ? { fatherName: row.fatherName.trim() } : {}),
    ...(row.fatherContactNo?.trim() ? { fatherContactNo: row.fatherContactNo.trim() } : {}),
    ...(row.motherName?.trim() ? { motherName: row.motherName.trim() } : {}),
    ...(row.motherContactNo?.trim() ? { motherContactNo: row.motherContactNo.trim() } : {}),
    ...(row.guardianName?.trim() ? { guardianName: row.guardianName.trim() } : {}),
    ...(row.guardianContact?.trim() ? { guardianContact: row.guardianContact.trim() } : {}),
    ...(row.email?.trim() ? { email: row.email.trim().toLowerCase() } : {}),
    ...(row.secondaryDepartment?.trim() ? { secondaryDepartment: row.secondaryDepartment.trim() } : {}),
    ...(row.course?.trim() ? { course: row.course.trim() } : {}),
    ...(row.dateOfAdmission?.trim() ? { dateOfAdmission: row.dateOfAdmission.trim() } : {}),
    ...(row.dateOfJoining?.trim() ? { dateOfJoining: row.dateOfJoining.trim() } : {}),
    ...(row.admissionNo?.trim() ? { admissionNo: row.admissionNo.trim() } : {}),
    ...(row.hallTicketNo?.trim() ? { hallTicketNo: row.hallTicketNo.trim() } : {}),
    ...(row.admissionType?.trim() ? { admissionType: admissionTypeOf(row.admissionType) } : {}),
    ...(row.entranceType?.trim() ? { entranceType: row.entranceType.trim() } : {}),
    ...(row.entranceRank?.trim() ? { entranceRank: row.entranceRank.trim() } : {}),
    ...(row.jeeRank?.trim() ? { jeeRank: row.jeeRank.trim() } : {}),
    ...(row.jeePercentage?.trim() ? { jeePercentage: row.jeePercentage.trim() } : {}),
    ...(parseYesNo(row.scholarship) !== undefined ? { scholarship: parseYesNo(row.scholarship) } : {}),
    ...(row.caste?.trim() ? { caste: row.caste.trim() } : {}),
    ...(row.subCaste?.trim() ? { subCaste: row.subCaste.trim() } : {}),
    ...(row.religion?.trim() ? { religion: row.religion.trim() } : {}),
    ...(row.nationality?.trim() ? { nationality: row.nationality.trim() } : {}),
    ...(row.motherTongue?.trim() ? { motherTongue: row.motherTongue.trim() } : {}),
    ...(row.bloodGroup?.trim() ? { bloodGroup: row.bloodGroup.trim() } : {}),
    ...(row.mobileNo?.trim() ? { mobileNo: row.mobileNo.trim() } : {}),
    ...(row.landLineNo?.trim() ? { landLineNo: row.landLineNo.trim() } : {}),
    ...(row.aadharNo?.trim() ? { aadharNo: row.aadharNo.trim() } : {}),
    ...(row.rationCardNo?.trim() ? { rationCardNo: row.rationCardNo.trim() } : {}),
    ...(row.bankAccountNo?.trim() ? { bankAccountNo: row.bankAccountNo.trim() } : {}),
    ...(row.bankName?.trim() ? { bankName: row.bankName.trim() } : {}),
    ...(row.ifscCode?.trim() ? { ifscCode: row.ifscCode.trim() } : {}),
    ...(row.lastAttendedInstitution?.trim() ? { lastAttendedInstitution: row.lastAttendedInstitution.trim() } : {}),
    ...(parseNumberOrUndefined(row.distanceFromResidenceKm) !== undefined ? { distanceFromResidenceKm: parseNumberOrUndefined(row.distanceFromResidenceKm) } : {}),
    ...(parseYesNo(row.hosteller) !== undefined ? { hosteller: parseYesNo(row.hosteller) } : {}),
    ...(parseYesNo(row.physicallyHandicapped) !== undefined ? { physicallyHandicapped: parseYesNo(row.physicallyHandicapped) } : {}),
    ...(parseHandicappedType(row.handicappedType) ? { handicappedType: parseHandicappedType(row.handicappedType) } : {}),
    ...(row.identificationMarks?.trim() ? { identificationMarks: row.identificationMarks.trim() } : {}),
    ...(row.temporaryAddress?.trim() ? { temporaryAddress: row.temporaryAddress.trim() } : {}),
    ...(parseYesNo(row.permanentAddressSameAsTemporary) !== undefined ? { permanentAddressSameAsTemporary: parseYesNo(row.permanentAddressSameAsTemporary) } : {}),
    ...(row.permanentAddress?.trim() ? { permanentAddress: row.permanentAddress.trim() } : {}),
    ...(row.state?.trim() ? { state: row.state.trim() } : {}),
    ...(row.district?.trim() ? { district: row.district.trim() } : {}),
    ...(parseYesNo(row.studiedOutsideAP) !== undefined ? { studiedOutsideAP: parseYesNo(row.studiedOutsideAP) } : {}),
    ...(row.studiedOutsideAPDetails?.trim() ? { studiedOutsideAPDetails: row.studiedOutsideAPDetails.trim() } : {}),
    ...(parseYesNo(row.familyIdLinkedOtherState) !== undefined ? { familyIdLinkedOtherState: parseYesNo(row.familyIdLinkedOtherState) } : {}),
    ...(row.familyIdLinkedOtherStateDetails?.trim() ? { familyIdLinkedOtherStateDetails: row.familyIdLinkedOtherStateDetails.trim() } : {}),
    ...(parseYesNo(row.parentsWorkingOutside) !== undefined ? { parentsWorkingOutside: parseYesNo(row.parentsWorkingOutside) } : {}),
    ...(row.parentsWorkingOutsideDetails?.trim() ? { parentsWorkingOutsideDetails: row.parentsWorkingOutsideDetails.trim() } : {}),
    ...(row.remarks?.trim() ? { remarks: row.remarks.trim() } : {}),
    // Seat type, parents' occupation / income and previous education - text, as typed.
    ...Object.fromEntries(
      ADMISSION_SHEET_TEXT_KEYS.flatMap((k) => {
        const v = row[k] == null ? "" : String(row[k]).trim();
        return v ? [[k, v]] : [];
      })
    ),
    createdAt: now,
    updatedAt: now,
  };
}
