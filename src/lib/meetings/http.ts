import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { actingName } from "@/lib/auth/adminActor";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import type { Actor, ActorRole } from "./access";
import { MeetingError, type Ctx } from "./server";

// Shared plumbing for the meeting routes, so each route file stays a thin guard + one service call:
//   guard -> actorFrom(session) -> service(...) -> publish(...) -> ok()  /  catch -> failure()
// Error bodies are always { error, code? }; `code` is a stable machine-readable reason (STALE, ALREADY_DECIDED, ...).

export const GENERIC_401 = "You do not have access, or your session has expired. Sign in again to continue.";
export const GENERIC_500 = "Unable to complete the request. Try again; if it continues, contact the administrator.";

export const ctxNow = (): Ctx => {
  const now = new Date();
  return { now, today: istDateKey(now), time: istTimeHHMM(now) };
};

/** The JSON body as an object (an array / scalar / missing body reads as {}). */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const b = await readJsonBody(request);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

export function failure(tag: string, err: unknown): NextResponse {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof MeetingError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: GENERIC_401 }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  // Firestore code 9 (FAILED_PRECONDITION) on a query = its composite index is not deployed (or still building).
  if ((err as { code?: number })?.code === 9 && /index/i.test(String((err as Error).message))) {
    return NextResponse.json({ error: "The meeting lists are not ready yet. Ask the administrator to deploy the database indexes, then try again.", code: "INDEX_MISSING" }, { status: 503 });
  }
  return NextResponse.json({ error: GENERIC_500 }, { status: 500 });
}

const ROLES: ActorRole[] = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER", "MANAGEMENT"];

/** Who is acting, as the rules see them. A College Admin acts as the Principal and is named "<name> (College Admin)". */
export async function actorFrom(
  db: Firestore, session: { uid: string; role: string; realRole?: string | null; collegeId?: string }, collegeId: string,
): Promise<Actor> {
  const role = session.role as ActorRole;
  if (!ROLES.includes(role)) throw new Error("UNAUTHORIZED");
  const user = (await db.collection("colleges").doc(collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined;
  const name = actingName(session, user?.name?.trim() || "Unknown");
  const departmentIds = role === "HOD" ? (await getHodDepartmentScope(db, collegeId, session.uid, { activeOnly: false })).ownDepartmentIds : [];
  return { uid: session.uid, name, role, departmentIds };
}

/**
 * The department an HOD is acting for: the one named, or their only one. An HOD of several departments must name one,
 * and only departments they head are accepted (never one taken from the client unchecked).
 */
export async function hodDepartment(db: Firestore, collegeId: string, uid: string, requested?: unknown): Promise<{ id: string; name: string }> {
  const scope = await getHodDepartmentScope(db, collegeId, uid, { activeOnly: false });
  // None named: a head of several departments is working in the one picked in "Working as" (the active-department
  // cookie narrows this scope to it); with no pick and several departments they must name one.
  let wanted = typeof requested === "string" ? requested.trim() : "";
  if (!wanted) {
    const active = await getHodDepartmentScope(db, collegeId, uid);
    wanted = active.ownDepartmentIds.length === 1 ? active.ownDepartmentIds[0] : scope.ownDepartmentIds.length === 1 ? scope.ownDepartmentIds[0] : "";
  }
  const i = scope.ownDepartmentIds.indexOf(wanted);
  if (i < 0) {
    throw scope.ownDepartmentIds.length
      ? new MeetingError(400, 'Switch to the department in "Working as" first, then try again.', "INVALID")
      : new MeetingError(403, "You do not head a department.", "FORBIDDEN");
  }
  return { id: wanted, name: scope.ownDepartmentNames[i] ?? "" };
}

/** `limit` and `cursor` query parameters. */
export function pagingFrom(url: string): { limit?: string; cursor?: string } {
  const p = new URL(url).searchParams;
  return { limit: p.get("limit") ?? undefined, cursor: p.get("cursor")?.slice(0, 128) || undefined };
}
