import {
  STAFF_EMPLOYEE_CATEGORY_LABELS, STAFF_EMPLOYEE_CATEGORY_VALUES,
  type StaffEmployeeCategory,
} from "@/types/supportingStaff";

/** "Regular" -> "Regular"; a record with none (or an unknown stored value) -> undefined, so the UI shows nothing. */
export function staffEmployeeCategoryLabel(value: unknown): string | undefined {
  return typeof value === "string" ? STAFF_EMPLOYEE_CATEGORY_LABELS[value as StaffEmployeeCategory] : undefined;
}

/**
 * The stored value for something typed in a spreadsheet: the key or the label, any case, spaces / dashes ignored
 * ("voucher", "VOUCHER", "Regular"). "Vocher" is accepted too - it is how the word is often spelt. Anything else -> undefined.
 */
export function matchStaffEmployeeCategory(raw: string | undefined | null): StaffEmployeeCategory | undefined {
  const key = (raw ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!key) return undefined;
  if (key === "vocher") return "VOUCHER";
  return STAFF_EMPLOYEE_CATEGORY_VALUES.find((v) => v.toLowerCase() === key || STAFF_EMPLOYEE_CATEGORY_LABELS[v].toLowerCase() === key);
}
