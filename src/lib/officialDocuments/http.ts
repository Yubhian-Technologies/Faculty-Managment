import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { actingName } from "@/lib/auth/adminActor";
import { ownDepartmentsOf } from "@/lib/departments/yearOwnership";
import { DocumentError } from "./server";
import { DocumentInputError } from "./rules";

const UNAUTHORIZED = "You do not have access, or your session has expired. Sign in again to continue.";
const SERVER_ERROR = "Unable to complete the request. Try again; if it continues, contact the administrator.";

/** One catch for every route of the module. */
export function documentErrorResponse(err: unknown, label: string): NextResponse {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return NextResponse.json({ error: UNAUTHORIZED }, { status: 401 });
  if (err instanceof DocumentError) return NextResponse.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, { status: err.status });
  if (err instanceof DocumentInputError) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error(`[official-documents ${label}]`, err);
  return NextResponse.json({ error: SERVER_ERROR }, { status: 500 });
}

type SessionLike = { uid: string; collegeId: string; email?: string; realRole?: string; role?: string; roles?: string[] };
export const heldRolesOf = (session: SessionLike) => [session.role, session.realRole, ...(session.roles ?? [])].filter((r): r is string => Boolean(r));

/** The departments an HOD heads (what their documents are written for); empty for everyone else. */
export async function authorDepartmentsOf(db: Firestore, session: SessionLike): Promise<string[]> {
  const held = heldRolesOf(session);
  // The College Office and the Exam Cell write for the whole college; only an HOD writes for a department.
  if (!held.includes("HOD") || held.includes("COLLEGE_OFFICE") || held.includes("EXAM_CELL")) return [];
  return ownDepartmentsOf(db, { collegeId: session.collegeId, uid: session.uid });
}

/** The signed-in person as saved in the document's history: their name from the college's user record. */
export async function actorOf(db: Firestore, session: SessionLike) {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  const name = String((snap.data() as { name?: string } | undefined)?.name ?? session.email ?? "");
  return { uid: session.uid, name: actingName(session, name), held: heldRolesOf(session), departments: await authorDepartmentsOf(db, session) };
}
