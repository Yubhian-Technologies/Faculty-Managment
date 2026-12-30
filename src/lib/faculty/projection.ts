// What a faculty LIST row carries for someone who only picks a person by name (another faculty member, a supporting
// staff login, an HOD looking at a parent department). Everything else on the record - national ids, bank, PF,
// addresses, date of birth, mobile numbers - stays with the people who manage it. A field a picker newly needs is
// added here on purpose, never by default.
export const PICKER_FACULTY_FIELDS = [
  "id", "userUid", "legalName", "honorific", "name", "employeeId", "department", "designation", "status",
  "employeeCategory", "officeOnly", "collegeEmail", "profilePhotoUrl", "joiningDate",
  "accessLevel", "orderRank", "seatLabels", "seatRoleCodes",
] as const;

export function toPickerFaculty<T extends Record<string, unknown>>(row: T): Partial<T> {
  return Object.fromEntries(PICKER_FACULTY_FIELDS.filter((k) => k in row).map((k) => [k, row[k]])) as Partial<T>;
}
