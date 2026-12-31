export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { resolveDepartmentId } from "@/lib/departments/resolve";
import { LAB_READ_ROLES, guardErrorResponse, serverErrorResponse } from "@/lib/labs/labAccess";
import { getLab, listLabs } from "@/lib/labs/labStore";
import { loadLabSchedules } from "@/lib/labs/labSchedule";
import { freeWindows } from "@/lib/labs/occupancy";
import { labsStaffedBy } from "@/lib/labs/labRules";
import type { Lab } from "@/types";

// The weekly view of labs: what each lab is booked for, which periods are free, and any clash. Read-only, for every
// college role. Free slots are computed here from the college's own period clock, so the screen only draws them.
//
// GET /api/college/labs/schedule?labId=X          one lab
//     /api/college/labs/schedule?department=X     labs that department may use (owned + shared)
//     /api/college/labs/schedule                  every active lab in the college
//     /api/college/labs/schedule?mine=1           the labs that name the signed-in Supporting Staff member in a role
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_READ_ROLES);
    const db = getAdminDb();
    const params = new URL(request.url).searchParams;
    const labId = params.get("labId")?.trim();
    const department = params.get("department")?.trim();

    let labs: Lab[];
    if (params.get("mine") === "1") {
      // Whose labs is taken from the login, never from the request.
      const own = await db.collection("colleges").doc(session.collegeId).collection("supportingStaff").where("userUid", "==", session.uid).limit(1).get();
      labs = own.empty ? [] : labsStaffedBy(await listLabs(db, session.collegeId), "SUPPORTING_STAFF", own.docs[0].id);
    } else if (labId) {
      const lab = await getLab(db, session.collegeId, labId);
      if (!lab) return NextResponse.json({ error: "Lab not found. It may have been deleted." }, { status: 404 });
      labs = [lab];
    } else if (department) {
      const resolved = resolveDepartmentId(await loadDepartmentIndex(db, session.collegeId), department);
      if (!resolved.ok) return NextResponse.json({ error: `Department "${department}" not found. Select a department from the list.` }, { status: 400 });
      labs = await listLabs(db, session.collegeId, { departments: [resolved.name] });
    } else {
      labs = await listLabs(db, session.collegeId);
    }

    const { schedules, bands, workingDays } = await loadLabSchedules(db, session.collegeId, labs);
    return NextResponse.json({
      bands,
      workingDays,
      labs: schedules.map((s) => ({ ...s, free: freeWindows(s.entries, bands, workingDays) })),
    });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs/schedule GET]", err);
    return serverErrorResponse();
  }
}
