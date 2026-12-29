import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import type { SessionPayload } from "@/lib/auth/verifySession";
import { GatePassError } from "./errors";
import type { ActingUser } from "./types";

// Route plumbing: authenticate -> parse -> one use-case -> respond. The only file that knows HTTP.

/** Roles that may reach these routes. The use-cases decide what each one may do. */
export const GATE_PASS_ROLES = ["STUDENT", "HOD", "PANEL_MEMBER"] as const;

export async function authenticate(...roles: string[]) {
  return requireCollegeMember(...roles);
}

/** Who is asking, for a request that only READS: the session already says it, so no document is read (the name is only ever saved). */
export function viewer(session: SessionPayload & { collegeId: string }): ActingUser {
  return { uid: session.uid, name: session.email || session.uid, collegeId: session.collegeId, roles: session.roles?.length ? session.roles : [session.role] };
}

/** The acting login with its CURRENT roles (live-checked by the guard) and display name. */
export async function actingUser(db: Firestore, session: SessionPayload & { collegeId: string }): Promise<ActingUser> {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  const asking = viewer(session);
  return { ...asking, name: (snap.data() as { name?: string } | undefined)?.name || asking.name };
}

export async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { throw new GatePassError("INVALID", "Enter the details and try again."); }
}

/** One place that turns anything thrown into the right response - never leaking internals. */
export function failure(err: unknown, tag: string) {
  if (err instanceof GatePassError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
