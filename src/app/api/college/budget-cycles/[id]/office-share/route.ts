export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { emitWorkflowNotification } from "@/lib/notifications/workflowNotifications";
import type { BudgetCycle, BudgetRequest } from "@/types";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(
      request,
      "COLLEGE_OFFICE",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "SUPER_ADMIN"
    );
    const { id } = await params;
    const db = getAdminDb();
    const cycleRef = db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(id);
    const now = new Date();
    const actorName = actingName(session, await resolveUserName(db, session.collegeId, session.uid));

    let cycleTitle = "";
    let financialYear = "";

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(cycleRef);
      const cycle = snap.data() as BudgetCycle | undefined;
      if (!snap.exists || !cycle || cycle.status !== "APPROVED") {
        throw new Error("CYCLE_NOT_APPROVED");
      }
      cycleTitle = cycle.title;
      financialYear = cycle.financialYear;

      tx.update(cycleRef, {
        officeShared: true,
        officeSharedAt: now,
        officeSharedBy: session.uid,
        officeSharedByName: actorName,
        updatedAt: now,
      });
    });

    // Stamp review metadata onto open requests in this cycle so Principal/VP sees Office verified them.
    const cycleReqsSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("budgetRequests")
      .where("budgetCycleId", "==", id)
      .get();

    const rejected = new Set(["PRINCIPAL_REJECTED", "FINANCE_REJECTED", "MANAGEMENT_REJECTED"]);
    for (const d of cycleReqsSnap.docs) {
      const r = d.data() as BudgetRequest;
      if (rejected.has(r.status)) continue;
      await d.ref.update({
        officeReviewedAt: now,
        officeReviewedBy: session.uid,
        officeReviewedByName: actorName,
      });
    }

    await writeAuditLogSafe(db, session.collegeId, {
      action: "BUDGET_OFFICE_SHARED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: id,
      details: { title: cycleTitle, financialYear },
    });

    const principalsSnap = await findUsersSnapshot(db, session.collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);
    for (const p of principalsSnap.docs) {
      await emitWorkflowNotification({
        db,
        collegeId: session.collegeId,
        toUid: p.id,
        type: "BUDGET_OFFICE_SHARED",
        title: "College Office Review Complete — Ready for Principal",
        message: `${actorName} finalized Salary Hike %, Income & Office Review for "${cycleTitle}" (${financialYear}). Budgets are ready to accept and submit to Finance.`,
        link: "/principal/budget",
        entityType: "budgetCycle",
        entityId: id,
        dedupeKey: `budget-office-shared:${id}:${p.id}`,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof Error && err.message === "CYCLE_NOT_APPROVED") {
      return NextResponse.json({ error: "Only an approved budget cycle can be shared with Principal." }, { status: 409 });
    }
    console.error("[college/budget-cycles/[id]/office-share POST]", err);
    return NextResponse.json({ error: "Unable to share office review with Principal" }, { status: 500 });
  }
}
