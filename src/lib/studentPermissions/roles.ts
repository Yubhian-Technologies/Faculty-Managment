// The one place the permission module names roles. Everything else imports these
// instead of repeating the string literals.

export const STUDENT_ROLE = "STUDENT";

/** Who may raise a request on students' behalf: any teaching login. */
export const FACULTY_RAISER_ROLES = ["PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL"] as const;

/** Roles a permission type can be limited to, in the order the configuration screen lists them. */
export const REQUESTER_ROLE_LABELS: Record<string, string> = {
  STUDENT: "Student", PANEL_MEMBER: "Faculty", HOD: "HOD", VICE_PRINCIPAL: "Vice Principal", PRINCIPAL: "Principal",
};

/** Who may see the department-wide (oversight) list. */
export const OVERSIGHT_ROLES = ["HOD", "VICE_PRINCIPAL", "PRINCIPAL", "COLLEGE_OFFICE"] as const;

/** Reads every request of the college (oversight list + one request), never raises or decides one. */
export const COLLEGE_VIEW_ROLES = ["COLLEGE_OFFICE"] as const;
export const viewsCollege = (roles: readonly string[]) => COLLEGE_VIEW_ROLES.some((r) => roles.includes(r));

/** Who may decide a request at any stage; their approval completes the whole request. */
export const OVERSEER_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL"] as const;

export const hasAnyRole = (roles: readonly string[], wanted: readonly string[]) => wanted.some((r) => roles.includes(r));
export const oversees = (roles: readonly string[]) => hasAnyRole(roles, OVERSEER_ROLES);
/**
 * Working as a department HOD (the HOD pages ask with `workAs=HOD`): a login that also holds the Vice Principal / Principal
 * seat (or reads the whole college) lists only its HOD departments. Only ever removes roles - never adds access.
 */
export const hodOnlyRoles = (roles: readonly string[]): string[] =>
  roles.includes("HOD") ? roles.filter((r) => !(OVERSEER_ROLES as readonly string[]).includes(r) && !(COLLEGE_VIEW_ROLES as readonly string[]).includes(r)) : [...roles];
/** A student-only login: can see requests that cover them but is never an approver. */
export const isStudentOnly = (roles: readonly string[]) => roles.length === 1 && roles[0] === STUDENT_ROLE;
