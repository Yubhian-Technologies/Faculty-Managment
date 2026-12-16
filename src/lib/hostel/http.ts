import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { requireCollegeMember, requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { hostelEnabledForCollege, hostelEnabledForLocation } from "./enabled";
import { HostelRefused } from "./rules";
import type { HostelActor } from "./server";

export const HOSTEL_STAFF_ROLES = ["ADMINISTRATION", "DEPUTY_CHIEF_WARDEN", "WARDEN", "SUPER_ADMIN"] as const;
/** Who sets up wardens and appoints representatives for every block. */
export const HOSTEL_HEAD_ROLES = ["ADMINISTRATION", "DEPUTY_CHIEF_WARDEN", "SUPER_ADMIN"] as const;

export const HOSTEL_OFF_MESSAGE = "Hostel is not available for your college.";
export const UNAUTHORIZED_MESSAGE = "You do not have access, or your session has expired. Sign in again to continue.";
export const SERVER_ERROR_MESSAGE = "Unable to complete the request. Try again; if it continues, contact the administrator.";

export interface HostelContext { db: Firestore; locationId: string; actor: HostelActor; role: string }

/** The signed-in hostel staff member, the location they work in (Super Admin names it with ?locationId=) and their name for the history. */
export async function hostelContext(request: Request, roles: readonly string[] = HOSTEL_STAFF_ROLES): Promise<HostelContext> {
  const session = await requireRole(...roles);
  const db = getAdminDb();
  const asked = new URL(request.url).searchParams.get("locationId");
  const locationId = session.role === "SUPER_ADMIN" ? (asked || session.locationId) : session.locationId;
  if (!locationId) throw new Error("NO_LOCATION_CONTEXT");
  if (!(await hostelEnabledForLocation(db, locationId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
  let name = "Super Admin";
  if (session.role !== "SUPER_ADMIN") {
    const me = await db.collection("locations").doc(locationId).collection("locationUsers").doc(session.uid).get();
    name = (me.data() as { name?: string } | undefined)?.name ?? session.email;
  }
  return { db, locationId, role: session.role, actor: { uid: session.uid, name, role: session.role } };
}

/** A college login (Hostel AO, Principal, Vice Principal, Super Admin): the college's own location and id. */
export async function aoContext(roles: readonly string[] = ["HOSTEL"]) {
  const session = await requireCollegeMember(...roles);
  const db = getAdminDb();
  const college = await db.collection("colleges").doc(session.collegeId).get();
  const locationId = (college.data() as { locationId?: string } | undefined)?.locationId ?? session.locationId;
  if (!locationId) throw new Error("NO_LOCATION_CONTEXT");
  if (!(await hostelEnabledForCollege(db, session.collegeId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
  return { db, locationId, collegeId: session.collegeId, session };
}

export function hostelError(err: unknown, tag: string): NextResponse {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof HostelRefused) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT", "NO_LOCATION_CONTEXT"].includes(err.message)) {
    return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
  }
  const auth = firebaseAuthErrorResponse(err);
  if (auth) return auth;
  const code = err && typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : undefined;
  const msg = err instanceof Error ? err.message : "";
  if (code === 8 || /RESOURCE_EXHAUSTED|Quota exceeded/i.test(msg)) {
    console.error(`[${tag}]`, err);
    return NextResponse.json(
      { error: "Database quota exceeded for today. Try again after quota reset or use the local Firestore emulator." },
      { status: 503 },
    );
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
}
