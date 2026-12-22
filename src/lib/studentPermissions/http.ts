import { FACULTY_RAISER_ROLES, OVERSIGHT_ROLES, STUDENT_ROLE } from "./roles";

// Roles the permission routes name. The route plumbing (authenticate, actingUser, failure, readJson, pageOptions) is shared:
// @/lib/http/collegeRoute.

export { OVERSIGHT_ROLES, STUDENT_ROLE };
export const ANY_PERMISSION_ROLE = [STUDENT_ROLE, ...FACULTY_RAISER_ROLES] as const;
