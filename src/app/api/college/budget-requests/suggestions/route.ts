export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { consolidatedStaffSalaryItem, currentPayMonth, loadStaffSalaryLines } from "@/lib/budget/staffSalaryLines";
import { isStaffSalariesItem, normalizeBudgetRequest, type BudgetCategoryGroup, type BudgetRequest } from "@/types";

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") return (value as { toMillis: () => number }).toMillis();
  if (value && typeof (value as { _seconds?: number })._seconds === "number") return (value as { _seconds: number })._seconds * 1000;
  return value ? new Date(value as string).getTime() : 0;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireCollegeContext(request, "HOD");
    const db = getAdminDb();
    const { searchParams } = new URL(request.url);
    const requestedDept = searchParams.get("department")?.trim();
    const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
    const department =
      requestedDept && hodDepts.includes(requestedDept) ? requestedDept : (hodDepts[0] ?? "");

    if (!department) {
      return NextResponse.json({ payMonth: currentPayMonth(), staffSalaries: [], previous: null });
    }

    const budgets = db.collection("colleges").doc(session.collegeId).collection("budgetRequests");
    const [lines, history] = await Promise.all([
      loadStaffSalaryLines(db, session.collegeId, department),
      budgets.where("department", "==", department).get(),
    ]);

    const last = history.docs
      .map((d) => normalizeBudgetRequest({ id: d.id, ...d.data() } as BudgetRequest))
      .filter((r) => !r.isEmergency && r.status === "FINANCE_APPROVED")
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
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[college/budget-requests/suggestions GET]", err);
    return NextResponse.json({ error: "Failed to load budget suggestions" }, { status: 500 });
  }
}
