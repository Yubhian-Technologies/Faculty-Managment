export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { emitWorkflowNotification, resolveWorkflowNotifications } from "@/lib/notifications/workflowNotifications";
import type { BudgetCycle, BudgetRequest } from "@/types";

export async function POST(request: Request) {
  try {
    const session = await requireCollegeContext(request, "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as { requestIds?: unknown; remarks?: string };
    const rawIds = Array.isArray(body.requestIds)
      ? body.requestIds.map((id) => String(id ?? "").trim()).filter(Boolean)
      : [];
    const requestIds = Array.from(new Set(rawIds));

    if (requestIds.length === 0) {
      return NextResponse.json(
        { error: "Select at least one accepted department budget to submit to Finance." },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const principalName = actingName(session, await resolveUserName(db, session.collegeId, session.uid));
    const actorRole: "PRINCIPAL" | "VICE_PRINCIPAL" =
      session.role === "VICE_PRINCIPAL" ? "VICE_PRINCIPAL" : "PRINCIPAL";
    const now = new Date();
    const submittedItems: Array<{ id: string; title: string; department: string; round: number }> = [];

    await db.runTransaction(async (tx) => {
      const col = db.collection("colleges").doc(session.collegeId).collection("budgetRequests");
      const cyclesCol = db.collection("colleges").doc(session.collegeId).collection("budgetCycles");
      const refs = requestIds.map((id) => col.doc(id));
      const snaps = await Promise.all(refs.map((r) => tx.get(r)));

      const cycleIds = new Set<string>();
      for (let i = 0; i < snaps.length; i++) {
        const snap = snaps[i];
        const data = snap.data() as BudgetRequest | undefined;
        if (!snap.exists || !data) {
          throw new Error(`NOT_FOUND:${requestIds[i]}`);
        }
        if (data.isEmergency) {
          throw new Error(`EMERGENCY_NOT_BATCH:${data.department}`);
        }
        if (data.status !== "PRINCIPAL_ACCEPTED") {
          throw new Error(`NOT_ACCEPTED:${data.department || snap.id}`);
        }
        if (data.budgetCycleId) cycleIds.add(data.budgetCycleId);
      }

      if (cycleIds.size > 0) {
        const cycleSnaps = await Promise.all(Array.from(cycleIds).map((cid) => tx.get(cyclesCol.doc(cid))));
        for (const cSnap of cycleSnaps) {
          const cycleData = cSnap.data() as BudgetCycle | undefined;
          if (cSnap.exists && cycleData && cycleData.officeShared !== true) {
            throw new Error(`OFFICE_REVIEW_PENDING:${cycleData.title}`);
          }
        }
      }

      const remarks = typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : undefined;

      for (let i = 0; i < snaps.length; i++) {
        const snap = snaps[i];
        const data = snaps[i].data() as BudgetRequest;
        const round = (data.history ?? []).length;
        const historyEntry = {
          action: "L1_FROZEN" as const,
          byRole: actorRole,
          byUid: session.uid,
          byName: principalName,
          at: now,
          ...(remarks ? { remarks } : {}),
        };

        tx.update(refs[i], {
          status: "L1_FROZEN",
          history: [...(data.history ?? []), historyEntry],
          updatedAt: now,
        });

        const auditRef = db.collection("colleges").doc(session.collegeId).collection("auditLogs").doc();
        tx.set(auditRef, {
          collegeId: session.collegeId,
          action: "BUDGET_REQUEST_VERIFIED",
          performedBy: session.uid,
          performedByName: principalName,
          targetId: snap.id,
          details: { title: data.title, department: data.department, batchSubmitCount: snaps.length },
          timestamp: now,
        });

        submittedItems.push({
          id: snap.id,
          title: data.title,
          department: data.department,
          round,
        });
      }
    });

    const financeSnap = await db.collection("systemUsers").where("role", "==", "FINANCE").get();

    for (const item of submittedItems) {
      await resolveWorkflowNotifications({
        db,
        collegeId: session.collegeId,
        entityType: "budgetRequest",
        entityId: item.id,
      });
      for (const f of financeSnap.docs) {
        await emitWorkflowNotification({
          db,
          collegeId: session.collegeId,
          toUid: f.id,
          type: "BUDGET_REQUEST_VERIFIED",
          title: "Budget Request Ready for Review",
          message: `${item.title} (${item.department}) was verified by ${principalName} and is ready for Finance review.`,
          link: "/finance/budget-approvals",
          entityType: "budgetRequest",
          entityId: item.id,
          dedupeKey: `budget-request-finance-review:${item.id}:${f.id}:${item.round}`,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      submittedCount: submittedItems.length,
      submittedIds: submittedItems.map((it) => it.id),
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json(
        { error: "You do not have access, or your session has expired. Sign in again to continue." },
        { status: 401 }
      );
    }
    if (err instanceof Error && err.message.startsWith("NOT_ACCEPTED:")) {
      const dept = err.message.slice("NOT_ACCEPTED:".length);
      return NextResponse.json(
        { error: `Budget for "${dept}" must be accepted first before submitting to Finance.` },
        { status: 409 }
      );
    }
    if (err instanceof Error && err.message.startsWith("NOT_FOUND:")) {
      return NextResponse.json({ error: "One or more selected budget requests were not found." }, { status: 404 });
    }
    if (err instanceof Error && err.message.startsWith("OFFICE_REVIEW_PENDING:")) {
      const cycleTitle = err.message.slice("OFFICE_REVIEW_PENDING:".length);
      return NextResponse.json(
        {
          error: `College Office must complete Salary Hike % & Office Review and share "${cycleTitle}" with Principal before submitting to Finance.`,
        },
        { status: 409 }
      );
    }
    if (err instanceof Error && err.message.startsWith("EMERGENCY_NOT_BATCH:")) {
      return NextResponse.json(
        { error: "Emergency budget requests cannot be batch-submitted through this endpoint." },
        { status: 400 }
      );
    }
    console.error("[college/budget-requests/submit-to-finance POST]", err);
    return NextResponse.json(
      { error: "Unable to submit budget requests to Finance. Try again." },
      { status: 500 }
    );
  }
}
