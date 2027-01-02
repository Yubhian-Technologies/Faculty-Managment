export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { computeApprovedIndentItems } from "@/lib/budget/approvedIndentItems";
import { LIBRARY_DEPARTMENT } from "@/lib/budget/indentRaiser";
import type { BudgetRequest, FinanceBudget, IndentRequest } from "@/types";

export async function GET(request: NextRequest) {
  try {
    const session = await requireCollegeContext(
      request,
      "HOD",
      "LIBRARY",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "SUPER_ADMIN"
    );
    const db = getAdminDb();
    const { searchParams } = new URL(request.url);
    const excludeIndentId = searchParams.get("excludeIndentId")?.trim() || undefined;
    const requestedDept = searchParams.get("department")?.trim() || undefined;

    let departments: string[] = [];
    if (session.role === "HOD") {
      departments = await resolveHodDepartments(db, session.collegeId, session.uid);
      if (requestedDept && departments.includes(requestedDept)) {
        departments = [requestedDept];
      }
    } else if (session.role === "LIBRARY") {
      departments = [LIBRARY_DEPARTMENT];
    } else if (requestedDept) {
      departments = [requestedDept];
    }

    if (session.role === "HOD" && departments.length === 0) {
      return NextResponse.json({ items: [], departments: [] });
    }

    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const [budgetReqSnap, financeBudgetSnap, indentSnap] = await Promise.all([
      collegeRef.collection("budgetRequests").where("status", "==", "FINANCE_APPROVED").get(),
      collegeRef.collection("financeBudgets").get(),
      collegeRef.collection("indentRequests").get(),
    ]);

    const budgetRequests = budgetReqSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as BudgetRequest
    );
    const financeBudgets = financeBudgetSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as FinanceBudget
    );
    const indentRequests = indentSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as IndentRequest
    );

    const items = computeApprovedIndentItems({
      budgetRequests,
      financeBudgets,
      indentRequests,
      departments: departments.length > 0 ? departments : undefined,
      excludeIndentId,
    });

    return NextResponse.json({ items, departments });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests/approved-items GET]", err);
    return NextResponse.json(
      { error: "Failed to load approved budget items" },
      { status: 500 }
    );
  }
}
