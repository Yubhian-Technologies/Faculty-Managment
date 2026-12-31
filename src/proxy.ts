import { NextResponse } from "next/server";
import { isOfficeViewPath } from "@/lib/auth/officeView";
import { readSession } from "@/lib/auth/sessionToken";
import type { NextRequest } from "next/server";
import { ROLE_DASHBOARD_PATHS, rolesInheritedBy } from "@/types/core";
import type { UserRole } from "@/types/core";
import { METHOD_HEADER, PATH_HEADER } from "@/lib/auth/readOnlyAccess";

// "/" is public so signed-out visitors land on the marketing page (src/app/page.tsx)
// instead of being force-redirected to /login before it can render; that page
// still client-side redirects signed-in users to their dashboard as before.
// The matcher's "public/" exclusion below doesn't actually cover files served
// from the public/ folder (Next.js serves them at the site root, not under
// /public/), so images that page references need to be listed here explicitly.
const PUBLIC_PATHS = [
  "/",
  "/login",
  "/careers",
  "/feedback",
  "/api/auth",
  "/location-interview",
  "/candidate-form",
  "/offer-acceptance",
  "/faculty-public",
  // The QR check printed on every issued certificate - opened by whoever holds the certificate.
  "/verify-certificate",
  // The QR on a downloaded Student Profile (lib/studentProfile/verify.ts).
  "/verify-profile",
  // The "Digitally Verified" QR on an exam fee receipt (lib/examFees/receiptVerify.ts).
  "/verify-receipt",
  // Online payment terms (lib/payments/terms.ts) and their PDF - read before paying, also from the signed-out /pay page.
  "/terms",
  // The fee counter's QR (lib/fees/counterPay.ts): the student's phone opens one payment by its random token.
  "/pay",
  // A visitor's own pass (lib/visitorPasses): opened from the link sent to them by its random code.
  "/visitor-pass",
  // Private status page: gated by its own passcode (lib/status/statusAccess.ts), not by a login.
  "/admin/status",
  "/about-team-illustration.png",
  // Letterhead logo for generated timetables (lib/timetable/logoAsset.ts) -
  // fetched by the PDF renderer and the spreadsheet export.
  "/vishnulogo.png",
  // Institution logos (public/institutions/) shown in the landing page hero marquee.
  "/institutions",
  // "Under Development" artwork (public/illustrations/).
  "/illustrations",
  // face-api.js model weights (public/models/) - fetched client-side by
  // MarkAttendanceDialog regardless of which authenticated role is checking
  // in, so this must stay reachable rather than fall under role path gating.
  "/models",
  // Push notifications and the Home Screen app (.claude/rules/push-notifications.md): the browser fetches these itself
  // and refuses a service worker behind a redirect, so they must never go to /login.
  "/sw.js",
  "/manifest.webmanifest",
  "/icons",
];

// /panel/interviews is shared - any staff role can be added as a panel member
const PANEL_INTERVIEWS_PATH = "/panel/interviews";
// /evaluation is the shared demo/interview scoring page - reachable by
// exactly the same roles as /panel/interviews, since any of them can be
// assigned as a panelist on a hiring batch.
const EVALUATION_PATH = "/evaluation";
// /candidate-profile is the shared read-only candidate dossier - reachable by
// HOD, Principal/VP and College Office (they each already read the same
// candidate/letter data via the college API guards).
const CANDIDATE_PROFILE_PATH = "/candidate-profile";
// /leave/adjustments (accept/decline a substitute/handover request) and
// /leave/revise/[id] (pick someone else after a decline) are shared across
// every leave-applicant role - see /api/leave/adjustment-requests and
// /api/leave/applications/[id]/adjustment-response.
const LEAVE_ADJUSTMENTS_PATH = "/leave";
// /certificates is the shared certificate workspace (approve, issue, register, setup) - an approval step can be
// any college role, the student's mentor or a named person, so every college staff role reaches it; the API
// decides what each one sees (only requests waiting on them, the register / setup for their roles).
const CERTIFICATES_PATH = "/certificates";
// /payslips: a faculty / staff member's own payslips and tax statement - every college staff role; the API
// only ever returns the signed-in person's own (found from their uid).
const PAYSLIPS_PATH = "/payslips";
// /visitor-passes: apply for a visitor's pass, approve one, and scan the visitors coming to meet you - every college
// staff role (any of them can be a walk-in visitor's host); the API decides what each one sees (lib/visitorPasses).
const VISITOR_PASSES_PATH = "/visitor-passes";
// /documents: the circulars, notices and letters sent to the signed-in person - every college login (the API decides what each one sees).
const DOCUMENTS_PATH = "/documents";
// /functional-units: "My Unit" for a faculty member who heads a Functional Unit (lib/functionalUnits) - any college staff
// role can be named a head; the API shows a unit only to its own head (or its parent unit's head).
const FUNCTIONAL_UNITS_PATH = "/functional-units";

// Per-role *own* (and explicitly-shared) path prefixes. Inherited lower-level
// dashboard paths are added on top of these by allowedPathsForRole().
const ROLE_PATH_MAP: Record<string, string[]> = {
  SUPER_ADMIN: ["/super-admin", PANEL_INTERVIEWS_PATH, EVALUATION_PATH],
  MANAGEMENT: ["/management"],
  WEBMASTER: ["/webmaster", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  HR: ["/hr", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  VISITOR_PASS_ADMIN: ["/visitor-desk"],
  THEATRE_ADMIN: ["/theatre-admin", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  SCHOLARSHIP_CELL: ["/scholarship"],
  DEPUTY_CHIEF_WARDEN: ["/deputy-chief-warden"],
  WARDEN: ["/warden"],
  ADMINISTRATION: ["/administration", "/location-staff-admin", "/location-dept-head"],
  HR_ADMIN: ["/hr-admin"],
  ADMIN_OFFICE: ["/admin-office"],
  LOCATION_STAFF_ADMIN: ["/location-staff-admin", "/location-dept-head"],
  PLACEMENT_DEPT: ["/placement-dept", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  LIBRARY: ["/library", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  HOSTEL: ["/hostel", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  PD: ["/pd", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  EXAM_CELL: ["/exam-cell", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  LOCATION_DEPT_HEAD: ["/location-dept-head"],
  PRINCIPAL: ["/principal", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  // Vice Principal mirrors Principal's authority (see AGENTS.md) - full access
  // to /principal/* alongside its own /vice-principal home.
  VICE_PRINCIPAL: ["/vice-principal", "/principal", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  // College Admin has its own dashboard under /college-admin (its pages are the Principal's, served at
  // this prefix by next.config.ts rewrites, plus the R&D modules at /college-admin/r-and-d). Its role is
  // still normalized to PRINCIPAL for auth (src/app/api/auth/session/route.ts, src/hooks/useAuth.ts), so
  // this entry is reached through the cookie's realRole - see the heldRoles line below. "/principal"
  // stays reachable so a link inside a shared page never dead-ends; the dashboard layout moves such a
  // visit back under /college-admin.
  COLLEGE_ADMIN: ["/college-admin", "/principal", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  // Director mirrors Principal's authority exactly, same as College Admin
  // above - normalized to PRINCIPAL for auth (api/auth/session, useAuth.ts).
  DIRECTOR: ["/principal", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  HOD: ["/hod", "/coordinator", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  // Normalized to HOD before the cookie is written (api/auth/session), so
  // this is only reached by a session issued before that existed - same paths.
  DEPARTMENT_OFFICE: ["/hod", "/coordinator", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  COLLEGE_OFFICE: ["/college-office", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  // Books, Loans and Reservations: Library unit staff only - the APIs check the unit (lib/library/desk.ts).
  COLLEGE_STAFF: ["/college-staff", "/library/books", "/library/loans", "/library/reservations", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  ACADEMICS: ["/academics", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  IQAC_COORDINATOR: ["/iqac-coordinator", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  T_AND_P: ["/t-and-p", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  R_AND_D: ["/r-and-d", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  RND_COORDINATOR: ["/rnd-coordinator"],
  PANEL_MEMBER: ["/panel", "/coordinator", EVALUATION_PATH, LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  SPECIAL_FACULTY: ["/special-faculty", LEAVE_ADJUSTMENTS_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  ACCOUNTS: ["/accounts", PANEL_INTERVIEWS_PATH, EVALUATION_PATH, CANDIDATE_PROFILE_PATH, LEAVE_ADJUSTMENTS_PATH],
  COLLEGE_ACCOUNTS: ["/college-accounts", CANDIDATE_PROFILE_PATH, CERTIFICATES_PATH, PAYSLIPS_PATH, VISITOR_PASSES_PATH, FUNCTIONAL_UNITS_PATH],
  FINANCE: ["/finance", LEAVE_ADJUSTMENTS_PATH],
  PURCHASE_DEPT: ["/purchase", LEAVE_ADJUSTMENTS_PATH],
  STUDENT: ["/student"],
};

// Segment-aware prefix match: "/hod" matches "/hod" and "/hod/x", never "/hodx".
function matchesPath(pathname: string, prefix: string): boolean {
  if (prefix === "/") return pathname === "/";
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => matchesPath(pathname, p));
}

// A role may reach its own paths plus the dashboards of every lower-level role it
// inherits within scope (L0–L6 hierarchy). This is coarse path gating only -
// real tenant/data isolation is still enforced by the per-route API guards.
function allowedPathsForRole(role: string): string[] {
  const own = ROLE_PATH_MAP[role] ?? [];
  const inherited = rolesInheritedBy(role as UserRole)
    .map((r) => ROLE_DASHBOARD_PATHS[r])
    .filter((p): p is string => Boolean(p));
  // /unit-approvals: an office unit's leave inbox (lib/officeUnits) - its API shows requests only to who decides them.
  return [...own, ...inherited, DOCUMENTS_PATH, "/unit-approvals"];
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // API requests are not gated here (every route guards itself), but the guard
  // behind them (lib/auth/liveRoles.ts) needs the HTTP method and path to give
  // a RESIGNED/RETIRED faculty member read-only access, and route guards never
  // receive either. Stamp them on EVERY /api request, always overwriting
  // whatever the client sent under the same names, so they can't be spoofed.
  if (pathname.startsWith("/api/")) {
    const headers = new Headers(request.headers);
    headers.set(METHOD_HEADER, request.method);
    headers.set(PATH_HEADER, pathname);
    return NextResponse.next({ request: { headers } });
  }

  if (isPublicPath(pathname) || pathname.startsWith("/_next")) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get("fms-session")?.value;

  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname + request.nextUrl.search);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const payload = await readSession<{ role?: string; realRole?: string; roles?: string[]; exp?: number }>(sessionCookie);
    if (!payload) throw new Error("invalid session");

    if (payload.exp && Date.now() / 1000 > payload.exp) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname + request.nextUrl.search);
      const response = NextResponse.redirect(loginUrl);
      response.cookies.delete({ name: "fms-session", path: "/" });
      return response;
    }

    const role = payload.role as string | undefined;
    // A signed session with no role must not pass through unchecked: treat it as invalid.
    if (!role) throw new Error("session has no role");
    {
      // A login can hold several roles at once (its own plus any seats - see
      // types/roleSeats.ts): page access is the union of each role's paths.
      // The API guards do the real, live check; this is coarse gating only.
      // realRole is the pre-normalization role (a College Admin's `role` reads PRINCIPAL), so its own
      // dashboard paths apply; it only ever adds the paths of the role the login really is.
      const heldRoles = Array.from(new Set([role, ...(payload.realRole ? [payload.realRole] : []), ...(payload.roles ?? [])]));
      const allowedPaths = Array.from(new Set(heldRoles.flatMap((r) => allowedPathsForRole(r))));
      // /pages/<id> are Super-Admin-built tabs (lib/customNav): open to every
      // signed-in role here, because who may open a given page is enforced by
      // its API (enabled + the page's roles + nav visibility), not by path.
      // The College Office also opens the Principal's college-wide pages, view only (lib/auth/officeView.ts).
      const hasAccess = allowedPaths.some((p) => matchesPath(pathname, p)) || pathname.startsWith("/pages/")
        || pathname === "/reports"
        || (heldRoles.includes("COLLEGE_OFFICE") && isOfficeViewPath(pathname));
      if (!hasAccess && pathname !== "/") {
        const defaultPath =
          allowedPaths[0] ?? "/login";
        return NextResponse.redirect(new URL(defaultPath, request.url));
      }
    }

    return NextResponse.next();
  } catch {
    // Unsigned / tampered / pre-signing cookie: drop it and sign in again.
    const response = NextResponse.redirect(new URL("/login", request.url));
    response.cookies.delete({ name: "fms-session", path: "/" });
    return response;
  }
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|public/).*)",
  ],
};
