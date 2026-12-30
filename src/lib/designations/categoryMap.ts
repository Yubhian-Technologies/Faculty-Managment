import { EMPLOYEE_CATEGORY_LABELS, EMPLOYEE_CATEGORY_VALUES, type EmployeeCategory } from "@/types/core";
import { STAFF_EMPLOYEE_CATEGORY_LABELS, STAFF_EMPLOYEE_CATEGORY_VALUES } from "@/types/supportingStaff";

/** Which Employee Category list applies to a catalog: Faculty's (Regular, Contract ...) or Supporting Staff's (Regular, Voucher). */
export type CategorySet = "FACULTY" | "STAFF";
export const categorySetOf = (catalogCategory: string): CategorySet => (catalogCategory === "FACULTY" ? "FACULTY" : "STAFF");
const VALUES: Record<CategorySet, readonly string[]> = { FACULTY: EMPLOYEE_CATEGORY_VALUES, STAFF: STAFF_EMPLOYEE_CATEGORY_VALUES };
const LABELS: Record<CategorySet, Record<string, string>> = { FACULTY: EMPLOYEE_CATEGORY_LABELS, STAFF: STAFF_EMPLOYEE_CATEGORY_LABELS };

// Which Employee Categories a Faculty designation is meant for (Settings > Designations, `employeeCategories` on the
// catalog entry). Pure, for the browser and the server alike.
//
// Nothing existing changes: a designation with NO list is open to EVERY category, and every catalog entry starts with
// no list. Only new faculty (Add Faculty, CSV import) are checked against a list an admin has set; editing an existing
// record never is, and a person's current designation always stays selectable.

/** A designation with no list (or no category chosen yet) allows any category. */
export function designationAllowsCategory(employeeCategories: readonly string[] | undefined | null, category: string | undefined | null): boolean {
  if (!employeeCategories?.length || !category) return true;
  return employeeCategories.includes(category);
}

/** The catalog entries offered for a category (entries with no list are always offered). */
export function designationsForCategory<T extends { employeeCategories?: string[] }>(items: T[], category: string | undefined | null): T[] {
  return items.filter((d) => designationAllowsCategory(d.employeeCategories, category));
}

/** A clean list from a request body: known categories of that list only, no repeats; null = not a list. */
export function cleanEmployeeCategories(raw: unknown, set: CategorySet = "FACULTY"): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  for (const v of raw) if (typeof v === "string" && VALUES[set].includes(v) && !out.includes(v)) out.push(v);
  return out;
}

/** "Regular, Contract" - for messages and the catalog list. */
export const employeeCategoriesLabel = (cats: readonly string[], set: CategorySet = "FACULTY") =>
  cats.map((c) => LABELS[set][c] ?? c).join(", ");

/** Why a NEW record can't have this designation with this category, or null when it can. */
export function categoryMismatchError(
  designation: string, employeeCategories: readonly string[] | undefined | null, category: string | undefined | null, set: CategorySet = "FACULTY",
): string | null {
  if (designationAllowsCategory(employeeCategories, category)) return null;
  return `"${designation}" is set for ${employeeCategoriesLabel(employeeCategories ?? [], set)} only (Settings > Designations). Choose a designation for ${LABELS[set][category as string] ?? category}.`;
}
