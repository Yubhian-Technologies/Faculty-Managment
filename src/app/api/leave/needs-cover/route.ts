export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { SCAN_COVER_STATUSES, findNeedsCover } from "@/lib/leave/needsCover";
import { isCoverAssignable } from "@/lib/leave/needsCoverLabels";

// Leaves with a class that has no substitute yet - for example a class that came back after a semester date was
// extended. Approved leaves and every leave still being decided are listed, each with its current status.
//  - HOD: own departments (not their own leave). Principal / Vice Principal: the whole college.
//  - College Office: the whole college, VIEW ONLY (`canAssign: false`).
// READ ONLY. Naming cover stays the existing Adjust Coverage step (PATCH applications/[id], action PROPOSE_COVERAGE),
// which keeps its own role and department checks, accepts only an approved leave or one waiting for the HOD, and asks the
// substitute to accept - `assignable` only tells the screen which rows may offer that button.
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const db = getAdminDb();
    const canAssign = session.role === "HOD" || session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL";
    const departments = session.role === "HOD" ? await resolveHodDepartments(db, session.collegeId, session.uid) : null;
    const rows = await findNeedsCover(db, session.collegeId, { departments, statuses: SCAN_COVER_STATUSES, exceptUid: session.uid });
    return NextResponse.json({ canAssign, requests: rows.map((r) => ({ ...r, assignable: canAssign && isCoverAssignable(r.status) })) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/needs-cover GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
