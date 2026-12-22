export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveUserName } from "@/lib/budget/departmentScope";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(request, "FINANCE", "SUPER_ADMIN");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      action: "REVISE" | "CLOSE";
      revisedAmount?: number;
      reason?: string;
    };

    if (body.action !== "REVISE" && body.action !== "CLOSE") {
      return NextResponse.json({ error: 'action must be "REVISE" or "CLOSE"' }, { status: 400 });
    }
    if (body.action === "REVISE") {
      const amt = Number(body.revisedAmount);
      if (!Number.isFinite(amt) || amt <= 0 || !body.reason?.trim()) {
        return NextResponse.json({ error: "Enter a valid positive revisedAmount and reason" }, { status: 400 });
      }
    }

    const db = getAdminDb();
    const ref = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("financeBudgets")
      .doc(id);
    const byName = await resolveUserName(db, session.collegeId, session.uid);
    const now = new Date();

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.data() as { collegeId?: string; status?: string; allocatedAmount: number; utilizedAmount?: number; revisions?: unknown[] } | undefined;
      if (!snap.exists || !data || data.collegeId !== session.collegeId) {
        throw new Error("NOT_FOUND");
      }
      if (data.status === "CLOSED") {
        throw new Error("ALREADY_CLOSED");
      }

      const auditRef = db.collection("colleges").doc(session.collegeId).collection("financeAuditLogs").doc();

      if (body.action === "REVISE") {
        const nextAmount = Number(body.revisedAmount);
        const utilized = Number(data.utilizedAmount ?? 0);
        if (nextAmount < utilized) {
          throw new Error(`BELOW_UTILIZED:${utilized}`);
        }
        const revision = {
          previousAmount: data.allocatedAmount,
          revisedAmount: nextAmount,
          reason: body.reason!.trim(),
          revisedBy: session.uid,
          revisedByName: byName,
          revisedAt: now,
        };
        tx.update(ref, {
          allocatedAmount: nextAmount,
          status: "REVISED",
          revisions: [...(data.revisions ?? []), revision],
          updatedAt: now,
        });
        tx.set(auditRef, {
          collegeId: session.collegeId,
          action: "BUDGET_REVISED",
          performedBy: session.uid,
          performedByName: byName,
          targetId: id,
          details: revision,
          timestamp: now,
        });
      } else {
        tx.update(ref, { status: "CLOSED", updatedAt: now });
        tx.set(auditRef, {
          collegeId: session.collegeId,
          action: "BUDGET_CLOSED",
          performedBy: session.uid,
          performedByName: byName,
          targetId: id,
          timestamp: now,
        });
      }
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }
    if (err instanceof Error && err.message === "ALREADY_CLOSED") {
      return NextResponse.json({ error: "Closed budgets cannot be modified." }, { status: 409 });
    }
    if (err instanceof Error && err.message.startsWith("BELOW_UTILIZED:")) {
      const utilized = err.message.split(":")[1];
      return NextResponse.json({ error: `Revised amount cannot be less than already utilized amount (${utilized}).` }, { status: 400 });
    }
    console.error("[college/finance-budgets/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
