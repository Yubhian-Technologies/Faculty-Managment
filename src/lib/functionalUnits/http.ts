import { NextResponse } from "next/server";
import { requireLocationMember, requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { UnitError } from "./rules";
import { adminActor, staffActor, type Actor } from "./server";

// Route plumbing for Functional Units: guard -> actor -> one server call -> respond. What each actor may do is decided
// in server.ts from the unit document and the caller's own roles.

/** College logins that can head a unit, or decide a request (HOD, Principal / VP). */
export const UNIT_STAFF_ROLES = [
  "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "EXAM_CELL", "ACADEMICS", "T_AND_P", "PLACEMENT_DEPT",
  "LIBRARY", "HOSTEL", "HR", "PD", "WEBMASTER", "IQAC_COORDINATOR", "R_AND_D", "RND_COORDINATOR", "THEATRE_ADMIN", "COLLEGE_STAFF",
] as const;

export async function requireUnitStaff(): Promise<{ db: FirebaseFirestore.Firestore; actor: Actor }> {
  const session = await requireRole(...UNIT_STAFF_ROLES);
  const db = getAdminDb();
  return { db, actor: await staffActor(db, session) };
}

export async function requireUnitAdministration(): Promise<{ db: FirebaseFirestore.Firestore; actor: Actor }> {
  const session = await requireLocationMember("ADMINISTRATION");
  const db = getAdminDb();
  return { db, actor: await adminActor(db, session) };
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json();
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new UnitError("Enter the details and try again.");
}

export const isId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

export function failure(err: unknown, tag: string) {
  if (err instanceof UnitError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT" || err.message === "NO_LOCATION_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
