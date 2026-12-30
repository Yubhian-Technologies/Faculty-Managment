import { EMPLOYEE_CATEGORY_LABELS, type EmployeeCategory } from "@/types/core";

// The three faculty groups. A group is worked out from Employee Category (and the Office-Only mark), never stored.
//   DEPT    - regular faculty: teach, check in and apply for leave.
//   COLLEGE - Professor of Practice, Visiting, Contract, Part Time, SBTET and Office-Only.
//   ADMIN   - GAD and Head Office.
// COLLEGE and ADMIN take no classes, do not check in and raise no leave requests: the College Office records
// their attendance and leave.

export type FacultyGroup = "DEPT" | "COLLEGE" | "ADMIN";
export const FACULTY_GROUP_LABELS: Record<FacultyGroup, string> = {
  DEPT: "Faculty - Department",
  COLLEGE: "Faculty - College",
  ADMIN: "Faculty - Admin",
};

export const COLLEGE_GROUP_CATEGORIES: EmployeeCategory[] = [
  "PROFESSOR_OF_PRACTICE", "ASST_PROF_OF_PRACTICE", "VISITING", "CONTRACT", "PART_TIME", "SBTET",
];
export const ADMIN_GROUP_CATEGORIES: EmployeeCategory[] = ["GAD", "HEAD_OFFICE"];
export const DEPT_GROUP_CATEGORIES: EmployeeCategory[] = ["REGULAR"];

// The forms ask in this order: Employment Group -> Employee Category -> Designation. The group is NOT stored - it
// stays worked out from the category (and the Office-Only mark), so every existing record keeps its group.
export const EMPLOYMENT_GROUP_LABELS: Record<FacultyGroup, string> = { DEPT: "Department", COLLEGE: "College", ADMIN: "Admin" };

/** The Employee Categories of one Employment Group. */
export const categoriesInGroup = (g: FacultyGroup): EmployeeCategory[] =>
  g === "DEPT" ? DEPT_GROUP_CATEGORIES : g === "COLLEGE" ? COLLEGE_GROUP_CATEGORIES : ADMIN_GROUP_CATEGORIES;

/** The group a category belongs to, by the category alone (the Office-Only mark is managed on its own page). */
export const categoryGroupOf = (category: string | null | undefined): FacultyGroup => facultyGroupOf({ employeeCategory: category });

/** The Employment Groups a role may choose (the College Office handles College and Admin faculty only). */
export const employmentGroupsFor = (role: string | null | undefined): FacultyGroup[] =>
  role === "COLLEGE_OFFICE" ? ["COLLEGE", "ADMIN"] : ["DEPT", "COLLEGE", "ADMIN"];

/**
 * "Office-Only" as a choice under College on Add Faculty. Never stored as a category: it saves Employee Category
 * Regular + the Office-Only mark, exactly what College Office > Faculty > Office-Only Faculty writes.
 */
export const OFFICE_ONLY_CHOICE = "OFFICE_ONLY";
/** Who may add a faculty member as Office-Only (the same people who may mark one). */
export const canAddOfficeOnly = (role: string | null | undefined) => role === "COLLEGE_OFFICE" || role === "PRINCIPAL" || role === "VICE_PRINCIPAL";

export interface FacultyGroupFields { employeeCategory?: string | null; officeOnly?: unknown }

const markedOfficeOnly = (r: FacultyGroupFields) => !!(r.officeOnly as { reason?: string } | undefined)?.reason;

/** A record with no category counts as DEPT, so older records keep working as before. */
export function facultyGroupOf(rec: FacultyGroupFields | null | undefined): FacultyGroup {
  const category = rec?.employeeCategory as EmployeeCategory | undefined;
  if (category && ADMIN_GROUP_CATEGORIES.includes(category)) return "ADMIN";
  if (rec && (markedOfficeOnly(rec) || (category && COLLEGE_GROUP_CATEGORIES.includes(category)))) return "COLLEGE";
  return "DEPT";
}

/**
 * True = takes no classes or academic work, no check-in, no leave requests. Office-Only Faculty always; the rest of the
 * College and Admin groups only when the college's Faculty groups switch is on (`groupsOn`, lib/faculty/facultyGroupsSwitch.ts).
 */
export function isNonTeachingFaculty(rec: FacultyGroupFields | null | undefined, groupsOn = false): boolean {
  if (!rec) return false;
  return markedOfficeOnly(rec) || (groupsOn && facultyGroupOf(rec) !== "DEPT");
}

/** The College Office adds and edits College and Admin faculty only; Regular faculty stay with the HOD and Principal. */
export const isOfficeOwnedFaculty = (rec: FacultyGroupFields | null | undefined) => facultyGroupOf(rec) !== "DEPT";
export const OFFICE_FACULTY_MESSAGE = "The College Office handles only College and Admin faculty. The HOD or Principal adds and edits Regular faculty.";

/** The Employee Categories a role may pick. */
export function employeeCategoriesFor(role: string | null | undefined): [EmployeeCategory, string][] {
  const all = Object.entries(EMPLOYEE_CATEGORY_LABELS) as [EmployeeCategory, string][];
  return role === "COLLEGE_OFFICE" ? all.filter(([employeeCategory]) => isOfficeOwnedFaculty({ employeeCategory })) : all;
}

/** Why this person can't be given academic work, or null when they can. */
export function noAcademicWorkMessage(rec: FacultyGroupFields | null | undefined, name?: string, groupsOn = false): string | null {
  const group = facultyGroupOf(rec);
  if (!isNonTeachingFaculty(rec, groupsOn)) return null;
  const who = name?.trim() || "This faculty member";
  if (markedOfficeOnly(rec!)) return `${who} is Office-Only (College Office > Faculty > Office-Only Faculty) and can't be given academic work.`;
  return `${who} is ${FACULTY_GROUP_LABELS[group]} (${EMPLOYEE_CATEGORY_LABELS[rec!.employeeCategory as EmployeeCategory]}) and can't be given academic work.`;
}
