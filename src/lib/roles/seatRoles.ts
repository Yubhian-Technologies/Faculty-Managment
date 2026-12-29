import { ROLE_LEVEL } from "@/types/core";
import type { UserRole } from "@/types/core";

// Roles that are SEATS (positions a person is appointed to) rather than a
// person's own employment type. Everything else a login can be - teaching
// faculty (PANEL_MEMBER), supporting staff (COLLEGE_STAFF), College Office,
// College Admin - is a primary role.
export const SEAT_ROLES: UserRole[] = [
  "PRINCIPAL", "COLLEGE_ADMIN", "VICE_PRINCIPAL", "ACADEMICS", "HOD",
  "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "RND_COORDINATOR", "PLACEMENT_DEPT", "EXAM_CELL", "LIBRARY",
  "HOSTEL", "PD", "WEBMASTER", "HR", "THEATRE_ADMIN",
];

// What someone's primary role can be set to when they step out of a legacy
// role-account seat and carry on as an ordinary employee.
export const PRIMARY_ROLE_CHOICES: UserRole[] = ["PANEL_MEMBER", "COLLEGE_STAFF", "COLLEGE_OFFICE"];

export function isSeatRole(role: string): role is UserRole {
  return (SEAT_ROLES as string[]).includes(role);
}

// A college has exactly one Principal, one Vice Principal, and one College
// Admin; HOD is one seat per department; Academics is the only named position that
// can exist more than once.
export function isSingletonSeatRole(role: string): boolean {
  return role !== "ACADEMICS" && !seatNeedsDepartment(role);
}

// University leadership posts. Each is its own seat with role PRINCIPAL, told apart by its label, one of each per college:
// the holder has the Principal's whole access, and their own leave and permissions are approved on submission
// (lib/roles/leadershipPosts.ts). The Vice Principal is a separate role and is unaffected.
export const LEADERSHIP_POST_TITLES = ["Vice Chancellor", "Pro Vice Chancellor", "Registrar"] as const;
export const PRINCIPAL_SEAT_TITLES = ["Principal", ...LEADERSHIP_POST_TITLES] as const;

// Every title a certificate step can name. Seats created before the leadership posts moved to PRINCIPAL still carry one of
// these on a VICE_PRINCIPAL seat until scripts/convert-leadership-posts.mjs has run.
export const VICE_PRINCIPAL_SEAT_TITLES = ["Vice Principal", "Vice Chancellor", "Pro Vice Chancellor", "Registrar"] as const;

/** The listed spelling of a Vice Principal level title, or null. A blank label means "Vice Principal". */
export function vicePrincipalTitle(label: string | undefined): string | null {
  const v = (label ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!v) return VICE_PRINCIPAL_SEAT_TITLES[0];
  return VICE_PRINCIPAL_SEAT_TITLES.find((t) => t.toLowerCase() === v) ?? null;
}

/** The leadership post a PRINCIPAL seat's label stands for, or null (the Principal's own seat). */
export function leadershipPostTitle(label: string | undefined): string | null {
  const v = (label ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return LEADERSHIP_POST_TITLES.find((t) => t.toLowerCase() === v) ?? null;
}

/** The title of a PRINCIPAL or VICE_PRINCIPAL seat; null for every other role. */
export function seatTitleOf(role: string, label: string | undefined): string | null {
  if (role === "PRINCIPAL") return leadershipPostTitle(label) ?? "Principal";
  if (role === "VICE_PRINCIPAL") return vicePrincipalTitle(label);
  return null;
}

/** What a holder of these Vice Principal level seats is called; "Vice Principal" wins when they hold it too. */
export function vicePrincipalHolderTitle(labels: string[]): string | null {
  const titles = labels.map(vicePrincipalTitle);
  return VICE_PRINCIPAL_SEAT_TITLES.find((t) => titles.includes(t)) ?? null;
}

// Does a users doc's STORED role make that account the very role a seat
// stands for (an old role-login)? College Admin has to be compared raw - it
// normalizes to PRINCIPAL everywhere else, which would make a College Admin
// account look like the Principal's.
export function roleMatchesSeat(storedRole: string, seatRole: string): boolean {
  if (storedRole === seatRole) return true;
  // A Department Office head is an HOD look-alike; a College Admin is NOT a
  // Principal's account, whatever they normalize to.
  return seatRole === "HOD" && storedRole === "DEPARTMENT_OFFICE";
}

// One seat per department: the HOD, and the R&D Coordinator who reviews that
// department's research submissions before they reach R&D.
export function seatNeedsDepartment(role: string): boolean {
  return role === "HOD" || role === "RND_COORDINATOR";
}

// The roles stored on a users doc can still be the un-normalized forms.
export function normalizeStoredRole(role: string): string {
  if (role === "COLLEGE_ADMIN") return "PRINCIPAL";
  if (role === "DEPARTMENT_OFFICE") return "HOD";
  return role;
}

// Who may put someone in a seat. College leadership - the College Admin, the
// Principal and the Vice Principal - all hold the same authority here, as do
// the tiers above (Super Admin, Management, the location's Administration).
// The Principal seat used to be reserved for the tiers above plus the College
// Admin; college leadership now appoints it too, so every seat answers to one
// list and there is no per-seat exception left.
//
// Judged on EVERY role this login can act as, not just its primary one. A seat
// is normally held by an ordinary person whose own account role stays
// PANEL_MEMBER - so a Principal-by-seat reads as `role: "PANEL_MEMBER"` with
// "PRINCIPAL" among `roles`. Matching on `role` alone showed them a Role
// Assignments page with no Change or Vacate on any seat, even though the
// server (requireRole -> resolveHeldRoles) had already accepted them as
// Principal. `roles` is exactly what api/auth/session sends the client
// (orderHeldRoles) and what requireRole puts on the session server-side, so
// both sides now answer identically.
export function canAssignSeat(actor: { role: string; realRole?: string; roles?: string[] }): boolean {
  const isCollegeAdmin = actor.realRole === "COLLEGE_ADMIN";
  const held = actor.roles && actor.roles.length > 0 ? actor.roles : [actor.role];
  const holds = (...allowed: string[]) =>
    held.some((r) => allowed.includes(normalizeStoredRole(r)));
  return (
    holds("SUPER_ADMIN", "MANAGEMENT", "ADMINISTRATION", "PRINCIPAL", "VICE_PRINCIPAL") ||
    isCollegeAdmin
  );
}

// Of the roles a person holds, the one a request should be evaluated as: the
// most senior (lowest ROLE_LEVEL number) among those the endpoint allows - so a
// faculty member who is also an HOD is treated as an HOD wherever the endpoint
// accepts both. On a tie the earlier entry wins, and `held` lists seat roles
// before the primary role.
export function pickEffectiveRole(held: string[], allowed: string[]): string | null {
  let best: string | null = null;
  let bestLevel = Infinity;
  for (const role of held) {
    if (!allowed.includes(role)) continue;
    const level = ROLE_LEVEL[role as UserRole] ?? 99;
    if (level < bestLevel) { best = role; bestLevel = level; }
  }
  return best;
}

// Does this login hold a role, whichever one the endpoint resolved it to?
//
// `requireRole` reduces a caller to ONE role - the most senior among those the
// endpoint allows (pickEffectiveRole above) - so `session.role` is not "who
// this person is", it is "which hat this endpoint put them in". Between two
// seats of the SAME seniority the pick is decided by seat order alone: someone
// who is both an HOD and the college's R&D head (both ROLE_LEVEL 4) resolves
// to "HOD" on every route that accepts both, and `session.role === "R_AND_D"`
// is then false for the actual R&D head - who could no longer verify a
// submission, or even see anyone else's. Ask this instead wherever the
// question is "is this person the R&D head / the Exam Cell / ...", rather than
// "which role is this request being evaluated as".
//
// It can never widen access: `roles` lists only roles the person really holds,
// re-derived live by requireRole (lib/auth/liveRoles.ts), not read from the
// cookie. notifyRole already resolves role broadcasts this way (lib/notify.ts).
export function holdsRole(
  session: { role: string; roles?: string[] },
  ...roles: string[]
): boolean {
  return [session.role, ...(session.roles ?? [])]
    .some((r) => roles.includes(normalizeStoredRole(r)));
}

// `held` ordering used everywhere: seat roles (most senior first), then the
// primary role, without duplicates.
export function orderHeldRoles(primary: string, seatRoles: string[]): string[] {
  const seats = Array.from(new Set(seatRoles.map(normalizeStoredRole)))
    .sort((a, b) => (ROLE_LEVEL[a as UserRole] ?? 99) - (ROLE_LEVEL[b as UserRole] ?? 99));
  return Array.from(new Set([...seats, normalizeStoredRole(primary)]));
}

// Seats that only teaching faculty can hold - the academic leadership line
// (department heads, academics heads, IQAC and R&D heads). Supporting staff and College
// Office never become an HOD. Every other seat (Principal, Vice Principal,
// T&P, Placement, Exam Cell, Library) can go to anyone. An old role account
// (whose own role IS a seat role) is always eligible: it's the seat's current
// or former holder, not a new appointment.
export const FACULTY_ONLY_SEAT_ROLES: UserRole[] = ["HOD", "ACADEMICS", "IQAC_COORDINATOR", "R_AND_D", "RND_COORDINATOR"];

export function canHoldSeat(personPrimaryRole: string, seatRole: string): boolean {
  if (!(FACULTY_ONLY_SEAT_ROLES as string[]).includes(seatRole)) return true;
  const primary = normalizeStoredRole(personPrimaryRole);
  return primary === "PANEL_MEMBER" || isSeatRole(primary);
}
