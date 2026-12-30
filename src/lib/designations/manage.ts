import type { Firestore } from "firebase-admin/firestore";
import { canHodManageFacultyDepartment, facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import type { DesignationCategory } from "@/types";

// Who may ADD / EDIT / DELETE each category of the designation catalogue. Faculty is Principal / VP-owned;
// Non-Technical Supporting Staff is Principal / VP / College Office-owned. Technical Supporting Staff titles are
// curated by college leadership, and by an HOD for THEIR OWN departments only (hodDesignationRights).
export const MANAGE_ROLES_BY_CATEGORY: Record<DesignationCategory, string[]> = {
  FACULTY: ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"],
  TECHNICAL: ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"],
  NON_TECHNICAL: ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "SUPER_ADMIN"],
};

export const OTHER_DEPARTMENTS_DESIGNATION = "This designation is shared with other departments. Ask the Principal to change it.";
export const NOT_YOUR_DEPARTMENT = "Select only your own departments.";

export function cleanDepartmentNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean)));
}

/** Null = no department limit (not an HOD). For an HOD: their departments, and whether a list is wholly theirs. */
export async function hodDesignationRights(db: Firestore, session: { collegeId: string; uid: string; role: string }) {
  if (session.role !== "HOD") return null;
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
  return {
    departments: facultyManageableDepartmentNames(scope),
    /** A designation is theirs when it names at least one department and every one is theirs. */
    owns: (names: string[] | undefined) => !!names?.length && names.every((n) => canHodManageFacultyDepartment(scope, n)),
  };
}
