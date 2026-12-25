export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import type { BudgetRequest } from "@/types";

// The faculty an HOD can name as the budget in-charge for one budget request: active faculty of the request's
// department, excluding the HOD and anyone who has resigned or retired. HOD only.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(request, "HOD");
    const { id } = await params;
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);

    const reqSnap = await college.collection("budgetRequests").doc(id).get();
    if (!reqSnap.exists) {
      return NextResponse.json({ error: "Budget request not found. It may have been deleted." }, { status: 404 });
    }
    const req = reqSnap.data() as BudgetRequest;
    if (req.hodUid !== session.uid) {
      const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
      if (!hodDepts.includes(req.department)) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
    }

    const [usersSnap, exited] = await Promise.all([
      college.collection("users").where("department", "==", req.department).get(),
      unavailableFacultyUidsOrNone(db, session.collegeId),
    ]);
    const candidates = usersSnap.docs
      .filter((d) => {
        const u = d.data() as { role?: string; isActive?: boolean };
        return u.role === "PANEL_MEMBER" && u.isActive !== false && d.id !== session.uid && !exited.has(d.id);
      })
      .map((d) => {
        const u = d.data() as { name?: string; designation?: string };
        return { uid: d.id, name: u.name ?? "Faculty", designation: u.designation ?? "" };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({ candidates });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-requests/[id]/incharge-candidates GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
