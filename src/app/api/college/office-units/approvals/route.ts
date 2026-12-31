export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { decideOfficeRequest, officeInbox } from "@/lib/officeUnits/approvals";
import { decidingOfficeUnits } from "@/lib/officeUnits/server";

// Leave and permission requests of office-unit staff, for the unit's head or the College Office (whichever the unit's
// settings name). Who may see and decide is checked live in lib/officeUnits, not by the role alone.
const ROLES = ["COLLEGE_STAFF", "COLLEGE_OFFICE", "LIBRARY", "EXAM_CELL", "T_AND_P"] as const;

async function decider(session: { uid: string; collegeId: string; email?: string }) {
  const db = getAdminDb();
  const user = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
  return { db, me: { uid: session.uid, collegeId: session.collegeId, name: String(user.get("name") ?? session.email ?? "") } };
}

function errorResponse(err: unknown) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error("[college/office-units/approvals]", err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    const { db, me } = await decider(await requireCollegeMember(...ROLES));
    const { all } = await decidingOfficeUnits(db, me.collegeId, me.uid);
    return NextResponse.json({ units: all, ...(await officeInbox(db, me, all)) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, me } = await decider(await requireCollegeMember(...ROLES));
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const out = await decideOfficeRequest(db, me, body);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    return errorResponse(err);
  }
}
