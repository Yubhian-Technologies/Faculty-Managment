import { resolveDepartmentId, type DepartmentIndex } from "@/lib/departments/resolve";
import { UNIVERSITY_ADMINISTRATION } from "@/lib/departments/universityAdministration";

export const DEPARTMENT_NOT_FOUND = "Department not found. It may have been deleted.";

/**
 * Whether a department text given for a faculty record names one that exists. University Administration is kept as a name
 * with no department document; a text matching more than one department is existing data and is not refused here.
 */
export function isKnownFacultyDepartment(index: DepartmentIndex, department: string): boolean {
  if (department.trim() === UNIVERSITY_ADMINISTRATION.name) return true;
  const found = resolveDepartmentId(index, department);
  return found.ok || found.reason === "ambiguous";
}
