import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { findOwnStudent } from "@/lib/students/ownContext";
import { TheatreRefused, studentEligibility, type Eligibility } from "./rules";
import type { TheatreStudent } from "./server";

export const THEATRE_WRITE_ROLES = ["THEATRE_ADMIN", "SUPER_ADMIN"] as const;
export const THEATRE_READ_ROLES = ["THEATRE_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"] as const;

export const UNAUTHORIZED_MESSAGE = "You do not have access, or your session has expired. Sign in again to continue.";
export const SERVER_ERROR_MESSAGE = "Unable to complete the request. Try again; if it continues, contact the administrator.";

/** One catch for every theatre route: refusals keep their own status, guards are 401, the rest 500. */
export function theatreError(err: unknown, tag: string): NextResponse {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof TheatreRefused) {
    // "Busy" is a request to try again shortly, not a failure: it carries Retry-After.
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status, headers: err.code === "BUSY" ? { "Retry-After": "1" } : undefined });
  }
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
}

/**
 * A student cannot flood booking, seat picking or cancelling: each has its own per-student budget per minute.
 * Returns the 429 to send, or null while the student is within it. The count is per server instance (see lib/security/rateLimit.ts),
 * so it stops a runaway script or a stuck retry loop on one instance; it is not a global guarantee.
 */
export const THEATRE_LIMITS = { book: 20, hold: 120, cancel: 20 } as const;
export function theatreRateLimited(action: keyof typeof THEATRE_LIMITS, uid: string, now = Date.now()): NextResponse | null {
  const r = checkRateLimit(`theatre:${action}:${uid}`, THEATRE_LIMITS[action], 60_000, now);
  if (r.allowed) return null;
  return NextResponse.json(
    { error: "Too many requests. Wait a moment and try again.", code: "RATE_LIMITED" },
    { status: 429, headers: { "Retry-After": String(r.retryAfterSeconds) } },
  );
}

export async function actorNameOf(db: Firestore, collegeId: string, uid: string, fallback: string): Promise<string> {
  try {
    const me = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    return (me.data() as { name?: string } | undefined)?.name ?? fallback;
  } catch {
    return fallback;
  }
}

export type OwnTheatreStudent =
  | { ok: true; student: TheatreStudent; eligibility: Eligibility }
  | { ok: false; response: NextResponse };

/** The signed-in student (from the session only) with the hostel / gender eligibility. */
export async function loadOwnTheatreStudent(db: Firestore, collegeId: string, uid: string): Promise<OwnTheatreStudent> {
  const own = await findOwnStudent(db, collegeId, uid);
  if (!own.ok) return { ok: false, response: NextResponse.json({ error: "Your login is not linked to a student record. Contact the College Office." }, { status: 404 }) };
  if (passwordChangeRequired(own.student)) return { ok: false, response: passwordChangeRequiredResponse() };
  const s = own.student;
  return {
    ok: true,
    eligibility: studentEligibility(s),
    student: { id: s.id, name: s.name, rollNumber: s.rollNumber ?? "", hosteller: s.hosteller, gender: s.gender, uid },
  };
}
