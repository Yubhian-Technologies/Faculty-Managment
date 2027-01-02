export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeContext, requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveUserProfile } from "@/lib/budget/departmentScope";
import { computeApprovedIndentItems, validateIndentItemsAgainstBudget } from "@/lib/budget/approvedIndentItems";
import { LIBRARY_DEPARTMENT, raiserDepartments, raiserRole, raiserTitle } from "@/lib/budget/indentRaiser";
import { isIndentVisibleToRole } from "@/lib/budget/indentVisibility";
import { notifyRole } from "@/lib/notify";
import {
  indentItemsTotal,
  type BudgetRequest,
  type FinanceBudget,
  type IndentItem,
  type IndentRequest,
  type IndentRequestType,
  type IndentStatus,
} from "@/types";
import { formatCurrency } from "@/lib/utils";

class BudgetItemValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetItemValidationError";
  }
}

function cleanItems(raw: unknown): IndentItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const item = entry as Partial<IndentItem>;
      const budgetRequestId = typeof item.budgetRequestId === "string" && item.budgetRequestId.trim() ? item.budgetRequestId.trim() : undefined;
      const budgetCategory = typeof item.budgetCategory === "string" && item.budgetCategory.trim() ? item.budgetCategory.trim() : undefined;
      const budgetItemId = typeof item.budgetItemId === "string" && item.budgetItemId.trim() ? item.budgetItemId.trim() : undefined;
      return {
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        description: String(item.description ?? "").trim(),
        quantity: Number(item.quantity) || 0,
        estimatedUnitPrice: Number(item.estimatedUnitPrice) || 0,
        ...(budgetRequestId ? { budgetRequestId } : {}),
        ...(budgetCategory ? { budgetCategory } : {}),
        ...(budgetItemId ? { budgetItemId } : {}),
      };
    })
    .filter((i) => i.description.length > 0 || !!i.budgetItemId);
}

function toMillis(v: unknown): number {
  if (v && typeof (v as { toMillis?: () => number }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  if (v && typeof (v as { _seconds?: number })._seconds === "number") {
    return (v as { _seconds: number })._seconds * 1000;
  }
  return v ? new Date(v as string).getTime() : 0;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireCollegeContext(
      request,
      "HOD",
      "LIBRARY",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "PURCHASE_DEPT",
      "FINANCE",
      "MANAGEMENT",
      "SUPER_ADMIN"
    );
    const db = getAdminDb();

    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("indentRequests")
      .get();

    let requests = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as IndentRequest);

    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get("status");
    const typeParam = searchParams.get("requestType");

    if (session.role === "HOD" || session.role === "LIBRARY") {
      const depts = await raiserDepartments(db, session.collegeId, session);
      // The Library sees its own budget's indents only, whoever raised them.
      requests = requests.filter(
        (r) => depts.includes(r.department) || (session.role === "HOD" && r.hodUid === session.uid)
      );
    } else {
      requests = requests.filter((r) => isIndentVisibleToRole(r, session.role));
    }

    if (statusParam) {
      const allowed = new Set(statusParam.split(",").map((s) => s.trim()).filter(Boolean));
      requests = requests.filter((r) => allowed.has(r.status));
    }

    if (typeParam) {
      requests = requests.filter((r) => r.requestType === typeParam);
    }

    requests.sort((a, b) => toMillis(b.updatedAt ?? b.createdAt) - toMillis(a.updatedAt ?? a.createdAt));

    return NextResponse.json({ requests }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests GET]", err);
    return NextResponse.json({ error: "Failed to load indent requests" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireCollegeMember("HOD", "LIBRARY");
    const db = getAdminDb();

    const body = (await request.json().catch(() => ({}))) as {
      title?: string;
      category?: string;
      requestType?: string;
      items?: unknown;
      isEmergency?: boolean;
      emergencyReason?: string;
    };

    const title = String(body.title ?? "").trim();
    const category = String(body.category ?? "").trim();
    const requestType = body.requestType as IndentRequestType;
    const isEmergency = body.isEmergency === true;
    const emergencyReason = String(body.emergencyReason ?? "").trim();
    const items = cleanItems(body.items);

    if (!title || !category) {
      return NextResponse.json({ error: "Title and category are required." }, { status: 400 });
    }
    if (isEmergency && !emergencyReason) {
      return NextResponse.json(
        { error: "Emergency reason is required for an Emergency Budget Indent." },
        { status: 400 }
      );
    }
    if (requestType !== "GOODS" && requestType !== "NON_GOODS") {
      return NextResponse.json({ error: "Request type must be GOODS or NON_GOODS." }, { status: 400 });
    }
    if (items.length === 0) {
      return NextResponse.json({ error: "Add at least one item with a description." }, { status: 400 });
    }
    if (items.some((i) => i.quantity <= 0 || i.estimatedUnitPrice < 0)) {
      return NextResponse.json(
        { error: "Every item needs a quantity greater than 0 and non-negative unit price." },
        { status: 400 }
      );
    }

    const [profile, hodDepts] = await Promise.all([
      resolveUserProfile(db, session.collegeId, session.uid),
      raiserDepartments(db, session.collegeId, session),
    ]);
    const department = session.role === "LIBRARY" ? LIBRARY_DEPARTMENT : hodDepts[0] || profile.department;
    if (!department) {
      return NextResponse.json({ error: "No department assigned to this HOD account." }, { status: 400 });
    }

    const now = new Date();
    const initialStatus: IndentStatus = "PENDING_PRINCIPAL_VERIFICATION";
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("indentRequests").doc();
    const guardRef = collegeRef.collection("indentQuotaGuards").doc(department.replace(/\//g, "_"));

    let verifiedItems: IndentItem[] = [];
    let docData: Record<string, unknown> = {};

    if (isEmergency) {
      verifiedItems = items.map((it) => ({
        id: it.id,
        description: it.description,
        quantity: it.quantity,
        estimatedUnitPrice: it.estimatedUnitPrice,
      }));
      docData = {
        collegeId: session.collegeId,
        hodUid: session.uid,
        hodName: profile.name,
        department,
        title,
        category,
        requestType,
        isEmergency: true,
        emergencyReason,
        items: verifiedItems,
        status: initialStatus,
        quotations: [],
        history: [
          {
            action: initialStatus,
            byRole: raiserRole(department),
            byUid: session.uid,
            byName: profile.name,
            at: now,
            remarks: `Emergency Reason: ${emergencyReason}`,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      await ref.set(docData);
    } else {
      await db.runTransaction(async (tx) => {
        const [budgetReqSnap, financeBudgetSnap, indentSnap, _guardSnap] = await Promise.all([
          tx.get(collegeRef.collection("budgetRequests").where("status", "==", "FINANCE_APPROVED")),
          tx.get(collegeRef.collection("financeBudgets")),
          tx.get(collegeRef.collection("indentRequests")),
          tx.get(guardRef),
        ]);
        void _guardSnap;

        const budgetRequests = budgetReqSnap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as BudgetRequest
        );
        const financeBudgets = financeBudgetSnap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as FinanceBudget
        );
        const existingIndents = indentSnap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as IndentRequest
        );

        const approvedOptions = computeApprovedIndentItems({
          budgetRequests,
          financeBudgets,
          indentRequests: existingIndents,
          departments: hodDepts.length > 0 ? hodDepts : [department],
        });

        const validation = validateIndentItemsAgainstBudget(items, requestType, approvedOptions);
        if (!validation.ok) {
          throw new BudgetItemValidationError(validation.error);
        }
        verifiedItems = validation.items;

        docData = {
          collegeId: session.collegeId,
          hodUid: session.uid,
          hodName: profile.name,
          department,
          title,
          category,
          requestType,
          items: verifiedItems,
          status: initialStatus,
          quotations: [],
          history: [
            {
              action: initialStatus,
              byRole: raiserRole(department),
              byUid: session.uid,
              byName: profile.name,
              at: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        };

        tx.set(guardRef, { department, updatedAt: now });
        tx.set(ref, docData);
      });
    }

    const totalStr = formatCurrency(indentItemsTotal(verifiedItems));
    const link = `/principal/indents/${ref.id}`;
    const msg = `${raiserTitle(department) === "Librarian" ? "Librarian " : ""}${profile.name} (${department}) raised ${isEmergency ? "an EMERGENCY " : "a "}${requestType === "GOODS" ? "Goods" : "Non-Goods"} indent "${title}" (${totalStr}) for review.`;

    await Promise.all([
      notifyRole(db, session.collegeId, "PRINCIPAL", "INDENT_SUBMITTED", "New Indent for Verification", msg, link),
      notifyRole(db, session.collegeId, "VICE_PRINCIPAL", "INDENT_SUBMITTED", "New Indent for Verification", msg, link),
    ]);

    return NextResponse.json({ id: ref.id, request: { id: ref.id, ...docData } }, { status: 201 });
  } catch (err) {
    if (err instanceof BudgetItemValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests POST]", err);
    return NextResponse.json({ error: "Failed to submit indent request" }, { status: 500 });
  }
}
