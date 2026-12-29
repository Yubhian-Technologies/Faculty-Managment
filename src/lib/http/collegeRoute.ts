import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import type { SessionPayload } from "@/lib/auth/verifySession";

// Shared plumbing for the college API routes that follow one shape: authenticate -> parse -> one service call -> respond.
// Student permissions, event requests and any later approval-style feature use these; none of them owns them.

/** The login performing an action, with its CURRENT roles (primary + seats). */
export interface ActingUser {
  uid: string; name: string; collegeId: string; roles: readonly string[];
  /** Lists on the HOD pages: only the department picked in "Working as" (an HOD of several, or the College Admin). */
  hodActiveOnly?: boolean;
}

/** The acting login with its CURRENT roles (live-checked by requireRole) and display name. */
export async function actingUser(db: Firestore, session: SessionPayload & { collegeId: string }): Promise<ActingUser> {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  const name = (snap.data() as { name?: string } | undefined)?.name || session.email || session.uid;
  return { uid: session.uid, name, collegeId: session.collegeId, roles: session.roles?.length ? session.roles : [session.role] };
}

export async function authenticate(...roles: string[]) {
  return requireCollegeMember(...roles);
}

/** One place that turns anything thrown into the right HTTP response - never leaking internals. */
export function failure(err: unknown, tag: string) {
  if (err instanceof ApprovalError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { throw new ApprovalError("INVALID", "Invalid request body", 400); }
}

export const pageOptions = (url: URL) => {
  const limit = Number(url.searchParams.get("limit"));
  const before = url.searchParams.get("before") ?? undefined;
  return { limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 50, ...(before ? { before } : {}) };
};
