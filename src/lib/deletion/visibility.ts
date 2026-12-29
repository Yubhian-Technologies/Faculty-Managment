import type { UserRole } from "@/types";

/** Kept with a role's hidden menu pages (settings/navVisibility.hiddenItems), though it is not a page. */
export const PERMANENT_DELETION_KEY = "feature:permanent-deletion";

/** The roles that may delete, so the ones Navigation Visibility offers to hide it from. */
export const PERMANENT_DELETION_ROLES: UserRole[] = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD", "COLLEGE_ADMIN"];
