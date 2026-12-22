import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { HiringError } from "./offerService";

/** Maps the errors every hiring route can throw to its response; returns null for anything else (the route logs it and answers 500). */
export function hiringErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof HiringError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  return null;
}

export async function actorOf(db: Firestore, collegeId: string, uid: string): Promise<{ uid: string; name: string }> {
  const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
  return { uid, name: (snap.data() as { name?: string } | undefined)?.name ?? "Unknown" };
}

export const SERVER_ERROR = { error: "Unable to complete the request. Try again; if it continues, contact the administrator." };
