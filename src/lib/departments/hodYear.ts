import type { Firestore } from "firebase-admin/firestore";
import { canHodEditDepartment, canHodManageFacultyDepartment, type HodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear } from "@/lib/departments/managedBranches";
import { loadYearRules, yearOwnerOf } from "@/lib/studentPermissions/directory";

type YearTarget = { department?: string | null; year?: number | string | null; courseId?: string | null };

/**
 * Is this section / slot / student's record this HOD's to act on? `canHodEditDepartment` only compares names, so a
 * Basic Science HOD who manages a branch for the 1st year would pass for that branch's 2nd-4th years too (and the
 * branch's HOD for the 1st year). Use this wherever the thing being acted on has a year.
 * A record with no year falls back to the department check.
 */
export async function hodOwnsYear(db: Firestore, collegeId: string, scope: HodDepartmentScope, t: YearTarget): Promise<boolean> {
  const department = t.department ?? "";
  if (!canHodEditDepartment(scope, department)) return false;
  if (t.year == null || t.year === "") return true;
  const rules = await loadYearRules(db, collegeId);
  return canHodEditDepartmentYear(scope, rules.departments, department, Number(t.year), rules.catalogOf(t.courseId ?? undefined));
}

/**
 * What this HOD may LOOK at: everything of their own department(s) and sub-departments, in every year, and of a branch
 * they only manage, just the years they manage. Returns a sync check, for filtering lists.
 */
export async function hodYearViewer(db: Firestore, collegeId: string, scope: HodDepartmentScope): Promise<(t: YearTarget) => boolean> {
  const rules = await loadYearRules(db, collegeId);
  return (t) => {
    const department = t.department ?? "";
    if (!canHodEditDepartment(scope, department)) return false;
    if (canHodManageFacultyDepartment(scope, department)) return true;
    if (t.year == null || t.year === "") return true;
    return canHodEditDepartmentYear(scope, rules.departments, department, Number(t.year), rules.catalogOf(t.courseId ?? undefined));
  };
}

/** `hodYearViewer` for a single record. */
export async function hodSeesYear(db: Firestore, collegeId: string, scope: HodDepartmentScope, t: YearTarget): Promise<boolean> {
  return (await hodYearViewer(db, collegeId, scope))(t);
}

/** The department whose HOD is told about `department` at `year` (the managing department for a shared year). */
export async function ownerDepartmentFor(db: Firestore, collegeId: string, department: string, year: number, courseId?: string): Promise<string> {
  return yearOwnerOf(await loadYearRules(db, collegeId), department, { year, courseId });
}
