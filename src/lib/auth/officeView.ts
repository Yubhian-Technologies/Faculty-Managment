// The College Office sees the whole college, view only: these Principal pages (and their sub-pages) open for a
// College Office login at their own /principal URLs, with every edit / approve control hidden
// (useCollegeViewOnly) - the API guards stay the real check (their writes still refuse the College Office).
// Approval pages (Leave Approvals, Budget, Hiring Requests, ...), Role Assignments and Settings are NOT here.

/** "/principal" alone = the dashboard (exact); the rest include their sub-pages. */
export const OFFICE_VIEW_PAGES = [
  "/principal",
  "/principal/day-report",
  "/principal/monthly-report",
  "/principal/faculty",
  "/principal/attendance-report",
  "/principal/attendance-reports",
  "/principal/courses",
  "/principal/timetable",
  "/principal/holiday-calendar",
  "/principal/counselling",
  "/principal/student-permissions",
  "/principal/mid-timetable",
  "/principal/internal-marks",
  "/principal/results-analysis",
  "/principal/circulars",
  "/principal/audit-logs",
] as const;

// Sub-pages under a listed page that still only the Principal side may open (they edit, never just show).
const EDIT_ONLY_SUBPAGES = [
  "/principal/holiday-calendar/import",
  "/principal/internal-marks/enter",
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** True for a page the College Office may open (view only). */
export function isOfficeViewPath(pathname: string): boolean {
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  if (EDIT_ONLY_SUBPAGES.some((p) => under(path, p))) return false;
  if (/\/(edit|credentials|new|import)(\/|$)/.test(path)) return false;
  return OFFICE_VIEW_PAGES.some((p) => (p === "/principal" ? path === p : under(path, p)));
}

/**
 * The view-only rule, from the login's roles: holds the College Office but not the Principal / Vice Principal
 * side (a College Admin's role reads PRINCIPAL, so it keeps full rights).
 */
export function isCollegeViewOnly(user: { role?: string | null; realRole?: string | null; roles?: readonly string[] | null; seatRoles?: readonly string[] | null } | null | undefined): boolean {
  if (!user) return false;
  const held = new Set([user.role, user.realRole, ...(user.roles ?? []), ...(user.seatRoles ?? [])].filter(Boolean) as string[]);
  if (!held.has("COLLEGE_OFFICE")) return false;
  return !["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR", "SUPER_ADMIN"].some((r) => held.has(r));
}
