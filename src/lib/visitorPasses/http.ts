import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { VisitorPassError } from "./rules";
import { actorOf, type Actor } from "./server";

// Route plumbing for visitor passes: guard -> actor -> one server call -> respond. The only file that knows HTTP.

/** Every college staff role: any of them can be a walk-in visitor's host. What each may do is decided in server.ts. */
export const VISITOR_PASS_ROLES = [
  "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE", "PANEL_MEMBER", "VISITOR_PASS_ADMIN", "EXAM_CELL", "ACADEMICS",
  "T_AND_P", "PLACEMENT_DEPT", "LIBRARY", "HOSTEL", "HR", "COLLEGE_ACCOUNTS", "PD", "WEBMASTER", "IQAC_COORDINATOR",
  "COLLEGE_STAFF", "R_AND_D", "THEATRE_ADMIN",
] as const;

/** College staff (with their college) or the gate desk (a LOCATION login, with its location's colleges). */
export async function authenticate() {
  const session = await requireRole(...VISITOR_PASS_ROLES);
  const desk = session.role === "VISITOR_PASS_ADMIN" || session.roles?.includes("VISITOR_PASS_ADMIN");
  if (desk ? !session.locationId : !session.collegeId) throw new Error(desk ? "NO_LOCATION_CONTEXT" : "NO_COLLEGE_CONTEXT");
  const db = getAdminDb();
  return { session, db, actor: await actorOf(db, session) };
}

/** The college a request is about: the desk names one of its location's (`?c=` / body), staff use their own. */
export function collegeFor(actor: Actor, requested: string | null | undefined): string {
  if (actor.deskColleges) {
    if (requested && actor.deskColleges.some((c) => c.id === requested)) return requested;
    throw new VisitorPassError("Select the college.");
  }
  if (!actor.collegeId) throw new VisitorPassError("You do not have access to this.", 403, "FORBIDDEN");
  return actor.collegeId;
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json();
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new VisitorPassError("Enter the details and try again.");
}

/** The address the visitor's link uses: APP_URL, else where this request came to. */
export const appUrlOf = (request: Request) => (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");

export const isId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

export function failure(err: unknown, tag: string) {
  if (err instanceof VisitorPassError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT" || err.message === "NO_LOCATION_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
