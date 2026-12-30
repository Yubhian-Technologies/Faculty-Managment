export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { listHandoverCandidates } from "@/lib/leave/handoverPool";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";

// Who the caller can name as an optional handover/point-of-contact for a leave
// request (LeaveRequest.handoverToUid, see LeaveApplyForm.tsx) - open to any
// leave-applicant role, unlike GET /api/college/users which is admin-facing.
// The pool depends on the caller's own role (a supporting-staff member is
// offered supporting staff, not classroom teachers - see lib/leave/
// handoverPool.ts), and when the requested leave dates are passed, anyone on
// leave or otherwise tied up in that range is left out.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const url = new URL(request.url);
    const fromISO = url.searchParams.get("fromDate");
    const toISO = url.searchParams.get("toDate");
    const db = getAdminDb();

    const identity = await resolveEmployeeIdentity(db, session.collegeId, session.uid);
    const candidates = await listHandoverCandidates(
      db, session.collegeId,
      { uid: session.uid, role: session.role, department: identity?.department ?? "" },
      fromISO && toISO && toISO >= fromISO ? { fromISO, toISO } : undefined
    );

    // Picker only (the shared pool also validates saved applications, which must not change): a
    // RESIGNED/RETIRED person can no longer cover anyone. No-op, zero reads, unless the switch is on.
    const exited = await unavailableFacultyUidsOrNone(db, session.collegeId);
    // Office-Only Faculty take over no academic duties (lib/faculty/officeOnly.ts).
    const officeOnly = await officeOnlySetOrNone(db, session.collegeId);
    const pickable = candidates.filter((c) => !exited.has(c.uid) && !officeOnly.uids.has(c.uid)).map((c) => ({ uid: c.uid, name: c.name, department: c.department }));
    // A department's faculty in its arranged order (Arrange Order on Staff Profiles); others stay as the pool lists them.
    // Office-unit staff pick who covers them from their own unit (the pool above is already that unit only).
    const unitCover = session.role === "COLLEGE_STAFF" && !!identity?.department && !(await departmentHasHod(db, session.collegeId, identity.department));
    return NextResponse.json({ candidates: await arrangeFacultyRows(db, session.collegeId, pickable, (c) => ({ department: c.department, userUid: c.uid })), unitCover });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/handover-candidates GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
