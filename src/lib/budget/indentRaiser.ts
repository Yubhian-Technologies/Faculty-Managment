import type { Firestore } from "firebase-admin/firestore";
import { getBudgetOfficeUnit } from "@/lib/budget/budgetUnits";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";

// Who raises and follows indents and purchase clearance requests: an HOD for their department(s), and the Library
// for its own budget. A record is the Library's when its department is the Library unit's.
export const LIBRARY_DEPARTMENT = getBudgetOfficeUnit("LIBRARY")!.departmentName;

export const isLibraryDepartment = (department: string | undefined): boolean =>
  department?.trim().toLowerCase() === LIBRARY_DEPARTMENT.toLowerCase();

/** The departments this login raises for. */
export async function raiserDepartments(db: Firestore, collegeId: string, session: { uid: string; role: string }): Promise<string[]> {
  return session.role === "LIBRARY" ? [LIBRARY_DEPARTMENT] : resolveHodDepartments(db, collegeId, session.uid);
}

/** The raiser's pages, for the links in their notifications. */
export const raiserBase = (department: string | undefined) => (isLibraryDepartment(department) ? "/library" : "/hod");
export const raiserRole = (department: string | undefined) => (isLibraryDepartment(department) ? ("LIBRARY" as const) : ("HOD" as const));
export const raiserTitle = (department: string | undefined) => (isLibraryDepartment(department) ? "Librarian" : "HOD");
