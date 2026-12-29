import { NextResponse } from "next/server";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { RegularizationError, type Viewer } from "@/lib/attendance/regularizationServer";
import type { Firestore } from "firebase-admin/firestore";

// Shared guard + error answer of the attendance regularization routes.
// The College Office only decides (Office-Only faculty, college staff); sending refuses anyone nobody decides for.
export const REGULARIZATION_ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", "COLLEGE_OFFICE", ...COLLEGE_STAFF_UNIT_HEAD_ROLES];

/** The caller as an approver / requester; `session` comes from the route's own requireCollegeMember(...REGULARIZATION_ROLES). */
export async function regularizationViewer(db: Firestore, session: { uid: string; role: string; collegeId: string }) {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  const viewer: Viewer = { uid: session.uid, role: session.role, name: String(snap.get("name") ?? "") };
  return { session, viewer };
}

export function regularizationErrorResponse(err: unknown, where: string) {
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  if (err instanceof RegularizationError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(`[${where}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
