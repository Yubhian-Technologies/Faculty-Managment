// Roles that no longer exist. Their old logins may still sit in the database (nothing was deleted), so:
//   - signing in with one is refused (api/auth/session), and
//   - a staff picker never offers one as a person (role seats, visitor hosts, leave history import).
// The Class Leader login (a section-bound "class representative" account) was removed on 30/12/2026, together with
// the students' Class Representatives (CR-1 / CR-2) feature.
export const REMOVED_ROLES: readonly string[] = ["CLASS_LEADER"];

export const isRemovedRole = (role: unknown): boolean => typeof role === "string" && REMOVED_ROLES.includes(role);

/** True for a stored login that is not a staff member: a student, or a login of a removed role. */
export const isNonStaffRole = (role: unknown): boolean => role === "STUDENT" || isRemovedRole(role);
