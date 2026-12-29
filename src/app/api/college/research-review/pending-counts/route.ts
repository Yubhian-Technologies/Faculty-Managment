export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { pendingCountsByModule } from "@/lib/research/pendingCounts";

// GET /api/college/research-review/pending-counts -> { counts: { <module slug>: number | null } }
//   The R&D head's landing page: how many records of each module wait for verification, counted by the database
//   (lib/research/pendingCounts.ts) instead of downloading every record. Only the college's R&D head may ask - the
//   same condition under which the module lists answer `?scope=all` with the whole college.

export async function GET() {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    if (!holdsRole(session, "R_AND_D")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
    }
    return NextResponse.json({ counts: await pendingCountsByModule(getAdminDb(), session.collegeId) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-review/pending-counts GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
