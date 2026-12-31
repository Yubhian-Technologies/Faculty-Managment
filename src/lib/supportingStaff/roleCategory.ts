import type { StaffGroup, SupportingStaffCategory } from "@/types/supportingStaff";
import { STAFF_CATEGORY_LABELS } from "@/types/supportingStaff";
import { staffGroupOf, type StaffGroupFields } from "@/lib/supportingStaff/staffGroup";

// Who owns which Supporting Staff record, by Staff Group (lib/supportingStaff/staffGroup.ts):
//   HOD            - Department staff of their own department(s), Technical and Non-Technical.
//   College Office - College and Admin staff, Technical and Non-Technical; Department staff to view and reset passwords only.
//   Library        - its own unit's Non-Technical staff (the department check is in the routes).
//   Principal / VP - see everyone; edit Non-Technical only; add nobody.
// The HOD's own-department check is in the routes too; these are only about the group and category.

/** See a record. Wider than acting on it: the College Office also sees Department staff (the HOD still owns them). */
export function canRoleViewStaff(role: string, rec: StaffGroupFields): boolean {
  return role === "COLLEGE_OFFICE" || canRoleAccessStaff(role, rec);
}

/** Create a record's login, and the base rule for editing it. */
export function canRoleAccessStaff(role: string, rec: StaffGroupFields): boolean {
  if (role === "HOD") return staffGroupOf(rec) === "DEPT";
  if (role === "COLLEGE_OFFICE") return staffGroupOf(rec) !== "DEPT";
  if (role === "LIBRARY") return rec.staffCategory !== "TECHNICAL";
  return true;
}

/**
 * Set a new password on a record's login. The HOD: Department staff (their own department is checked in the route).
 * The College Office: every group, Department staff included, though the record itself stays the HOD's.
 */
export function canRoleResetStaffPassword(role: string, rec: StaffGroupFields): boolean {
  if (role === "HOD") return staffGroupOf(rec) === "DEPT";
  return role === "COLLEGE_OFFICE";
}

/** Edit or delete a record. */
export function canRoleEditStaff(role: string, rec: StaffGroupFields): boolean {
  if (role === "PRINCIPAL" || role === "VICE_PRINCIPAL") return rec.staffCategory !== "TECHNICAL";
  return canRoleAccessStaff(role, rec);
}

/** Add a new record to a group. */
export function canRoleCreateSupportingStaff(role: string, category: SupportingStaffCategory, group: StaffGroup): boolean {
  if (role === "HOD") return group === "DEPT";
  if (role === "COLLEGE_OFFICE") return group !== "DEPT";
  if (role === "LIBRARY") return group === "COLLEGE" && category === "NON_TECHNICAL";
  return false;
}

/** The group a new record gets when none is asked for. */
export function defaultStaffGroup(role: string): StaffGroup {
  return role === "HOD" ? "DEPT" : "COLLEGE";
}

/**
 * Move a record to another group. The HOD may hand a Department person to the College group; only the College Office
 * puts anyone in Admin (which ends their own check-in and leave requests) or sends them back to a department.
 */
export function canRoleMoveStaffGroup(role: string, from: StaffGroup, to: StaffGroup): boolean {
  if (from === to) return true;
  if (role === "HOD") return from === "DEPT" && to === "COLLEGE";
  if (role === "COLLEGE_OFFICE") return from !== "DEPT";
  return false;
}

export function supportingStaffCategoryLabel(category: SupportingStaffCategory): string {
  return STAFF_CATEGORY_LABELS[category] ?? category;
}
