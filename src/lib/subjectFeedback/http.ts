import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { FeedbackError } from "./rules";
import { actorOf } from "./server";

// Route plumbing for subject feedback: guard -> actor -> one server call -> respond. The only file that knows HTTP.

/** Staff who open forms or read results; what each may do is decided in server.ts. */
export const FEEDBACK_STAFF_ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS"] as const;

export async function requireFeedbackStaff() {
  const session = await requireCollegeMember(...FEEDBACK_STAFF_ROLES);
  const db = getAdminDb();
  return { db, actor: await actorOf(db, session) };
}

export async function requireFeedbackStudent() {
  const session = await requireCollegeMember("STUDENT");
  return { db: getAdminDb(), collegeId: session.collegeId, uid: session.uid };
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json();
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new FeedbackError("Enter the details and try again.");
}

export const viewOf = (v: string | null): "mine" | "department" | "college" => (v === "department" || v === "college" ? v : "mine");

export function failure(err: unknown, tag: string) {
  if (err instanceof FeedbackError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
