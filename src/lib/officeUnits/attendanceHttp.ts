// The unit head's attendance routes: who is calling, and errors as JSON. Heading a unit is checked in ./attendance.

import { NextResponse } from "next/server";
import { RegularizationError } from "@/lib/attendance/regularizationServer";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { getAdminDb } from "@/lib/firebase/admin";
import { OfficeAttendanceError, type Head } from "./attendance";

export const HEAD_ROLES = ["COLLEGE_STAFF", "COLLEGE_OFFICE", "LIBRARY", "EXAM_CELL", "T_AND_P"] as const;

export async function headOf(session: { uid: string; collegeId: string; email?: string }): Promise<{ db: FirebaseFirestore.Firestore; head: Head }> {
  const db = getAdminDb();
  const user = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  return { db, head: { uid: session.uid, collegeId: session.collegeId, name: String(user.get("name") ?? session.email ?? "") } };
}

export function failure(err: unknown, label: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof OfficeAttendanceError || err instanceof RegularizationError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${label}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
