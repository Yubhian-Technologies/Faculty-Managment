export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import type { Firestore } from "firebase-admin/firestore";

async function getUserName(db: Firestore, collegeId: string, uid: string): Promise<string> {
  if (!collegeId || !uid) return "Unknown";
  try {
    const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    return (snap.data() as { name?: string } | undefined)?.name ?? "Unknown";
  } catch {
    return "Unknown";
  }
}

const ACTION_TO_AUDIT: Record<string, string> = {
  APPROVED: "EXPENSE_REQUEST_APPROVED",
  REJECTED: "EXPENSE_REQUEST_REJECTED",
  RETURNED: "EXPENSE_REQUEST_RETURNED",
};

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(request, "FINANCE", "SUPER_ADMIN");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      action: "APPROVED" | "REJECTED" | "RETURNED";
      remarks?: string;
    };

    const { action, remarks } = body;
    if (!action || !ACTION_TO_AUDIT[action]) {
      return NextResponse.json(
        { error: 'action must be "APPROVED", "REJECTED", or "RETURNED"' },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("financeExpenseRequests").doc(id);
    const byName = await getUserName(db, session.collegeId, session.uid);
    const now = new Date();
    const historyEntry = { action, by: session.uid, byName, at: now, ...(remarks !== undefined && { remarks }) };

    // One transaction: only a PENDING request is decided, and the budget's used amount moves with the decision - a
    // second approval adds nothing, and two expenses approved at once can't both take the same balance.
    const refused = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || (snap.data() as { collegeId?: string })?.collegeId !== session.collegeId) {
        return { error: "Record not found. It may have been deleted.", status: 404 };
      }
      const expense = snap.data() as { status?: string; history?: unknown[]; budgetId: string; amount: number };
      if (expense.status !== "PENDING") {
        return { error: `Unable to update the expense request. It has already been ${String(expense.status).toLowerCase()}.`, status: 409 };
      }

      // Verify available budget balance before approving
      if (action === "APPROVED") {
        const budgetRef = college.collection("financeBudgets").doc(expense.budgetId);
        const budgetSnap = await tx.get(budgetRef);
        if (!budgetSnap.exists) return { error: "Linked budget not found. It may have been deleted.", status: 404 };
        const budget = budgetSnap.data() as { allocatedAmount: number; utilizedAmount: number };
        const available = budget.allocatedAmount - budget.utilizedAmount;
        if (expense.amount > available) {
          return { error: `Expense exceeds remaining budget balance (available: ${available})`, status: 400 };
        }
        tx.update(budgetRef, { utilizedAmount: budget.utilizedAmount + expense.amount, updatedAt: now });
      }

      tx.update(ref, {
        status: action,
        financeRemarks: remarks ?? "",
        history: [...(expense.history ?? []), historyEntry],
        updatedAt: now,
      });
      tx.set(college.collection("financeAuditLogs").doc(), {
        collegeId: session.collegeId,
        action: ACTION_TO_AUDIT[action],
        performedBy: session.uid,
        performedByName: byName,
        targetId: id,
        details: remarks !== undefined ? { remarks } : {},
        timestamp: now,
      });
      return null;
    });
    if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/finance-expense-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
