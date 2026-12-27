export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { backfillCycleOfficeUnitsIfNeeded } from "@/lib/budget/ensureCycleStubs";
import { normalizeBudgetRequest, type BudgetCycle, type BudgetRequest } from "@/types";

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeContext(
      request,
      "COLLEGE_OFFICE",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "FINANCE",
      "SUPER_ADMIN"
    );
    const db = getAdminDb();

    await backfillCycleOfficeUnitsIfNeeded({
      db,
      collegeId: session.collegeId,
    });

    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const [reqSnap, cyclesSnap] = await Promise.all([
      collegeRef.collection("budgetRequests").get(),
      collegeRef.collection("budgetCycles").get(),
    ]);

    const requests = reqSnap.docs
      .map((d) => normalizeBudgetRequest({ id: d.id, ...d.data() } as BudgetRequest))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

    const cycles = cyclesSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as BudgetCycle)
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

    const latestApprovedCycle = cycles.find((c) => c.status === "APPROVED") ?? null;

    return NextResponse.json({ requests, cycles, latestApprovedCycle });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[college/budget-requests/consolidated GET]", err);
    return NextResponse.json({ error: "Unable to load consolidated budget data" }, { status: 500 });
  }
}
