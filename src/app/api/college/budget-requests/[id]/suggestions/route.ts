export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { isBudgetIncharge } from "@/lib/budget/incharge";
import { consolidatedStaffSalaryItem, currentPayMonth, loadStaffSalaryLines } from "@/lib/budget/staffSalaryLines";
import { isStaffSalariesItem, normalizeBudgetRequest, type BudgetCategoryGroup, type BudgetRequest } from "@/types";

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") return (value as { toMillis: () => number }).toMillis();
  if (value && typeof (value as { _seconds?: number })._seconds === "number") return (value as { _seconds: number })._seconds * 1000;
  return value ? new Date(value as string).getTime() : 0;
}

// What the budget form fills in by itself when a category is picked:
//   staffSalaries - one line per active faculty member of the department, priced from Payroll (HOD only: pay is
//                   confidential, so the budget in-charge never gets it);
//   previous      - the department's last Finance-approved budget, so each category can start from last year's
//                   lines. Staff Salaries is left out of it (it is generated from today's staff, not copied).
// Read only; the browser's lines are re-priced on the server again when a budget is saved.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(request, "HOD", "PANEL_MEMBER");
    const { id } = await params;
    const db = getAdminDb();
    const budgets = db.collection("colleges").doc(session.collegeId).collection("budgetRequests");

    const snap = await budgets.doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Budget request not found. It may have been deleted." }, { status: 404 });
    }
    const req = snap.data() as BudgetRequest;

    const isHod = session.role === "HOD";
    if (isHod) {
      if (req.hodUid !== session.uid) {
        const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
        if (!hodDepts.includes(req.department)) {
          return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
        }
      }
    } else if (!isBudgetIncharge(req, session.uid)) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    const [lines, history] = await Promise.all([
      isHod ? loadStaffSalaryLines(db, session.collegeId, req.department) : Promise.resolve([]),
      budgets.where("department", "==", req.department).get(),
    ]);

    const last = history.docs
      .map((d) => normalizeBudgetRequest({ id: d.id, ...d.data() } as BudgetRequest))
      .filter((r) => r.id !== id && !r.isEmergency && r.status === "FINANCE_APPROVED")
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))[0];

    const withoutStaff = (groups: BudgetCategoryGroup[]) =>
      groups
        .filter((g) => g.category !== "Staff Salaries")
        .map((g) => ({
          ...g,
          items: (g.items ?? []).filter((i) => !isStaffSalariesItem(g.category, i, g.subCategory)),
        }))
        .filter((g) => g.items.length > 0);

    const consolidated = consolidatedStaffSalaryItem(lines);

    return NextResponse.json({
      payMonth: currentPayMonth(),
      staffSalaries: consolidated ? [consolidated] : [],
      previous: last
        ? { id: last.id, title: last.title, academicYear: last.academicYear, nonRecurring: withoutStaff(last.nonRecurring), recurring: withoutStaff(last.recurring) }
        : null,
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-requests/[id]/suggestions GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
