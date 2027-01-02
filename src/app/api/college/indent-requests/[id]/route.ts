export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { computeApprovedIndentItems, validateIndentItemsAgainstBudget } from "@/lib/budget/approvedIndentItems";
import { raiserBase, raiserDepartments, raiserRole, raiserTitle } from "@/lib/budget/indentRaiser";
import { isIndentVisibleToRole } from "@/lib/budget/indentVisibility";
import { notify, notifyRole } from "@/lib/notify";
import { numberToIndianRupeesWords } from "@/lib/budget/rupeesInWords";
import {
  buildQuotationTermsSummary,
  computeQuotationTotals,
  indentItemsTotal,
  type BudgetRequest,
  type FinanceBudget,
  type IndentGrnDetails,
  type IndentGrnItem,
  type IndentItem,
  type IndentPurchaseOrder,
  type IndentPurchaseOrderItem,
  type IndentQuotation,
  type IndentQuotationItemPrice,
  type IndentRequest,
  type IndentRequestType,
  type IndentStatus,
} from "@/types";
import { formatCurrency } from "@/lib/utils";

class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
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

function cleanQuoteItemPrices(raw: unknown): IndentQuotationItemPrice[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned = raw
    .map((entry) => {
      const it = entry as Partial<IndentQuotationItemPrice>;
      const quantity = Number(it.quantity) || 0;
      const unitRate = Number(it.unitRate) || 0;
      return {
        itemId: String(it.itemId ?? "").trim(),
        description: String(it.description ?? "").trim(),
        quantity,
        unitRate,
        total: Math.round(quantity * unitRate * 100) / 100,
      };
    })
    .filter((it) => it.description.length > 0 && it.quantity > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeQuotationEntry(
  q: Partial<IndentQuotation>,
  addedBy?: "PURCHASE_DEPT" | "FINANCE"
): IndentQuotation {
  const rawItemPrices = cleanQuoteItemPrices(q.itemPrices);
  const hasAnyRate = !!rawItemPrices?.some((it) => it.unitRate > 0);
  const itemPrices = hasAnyRate ? rawItemPrices : undefined;
  const totals = computeQuotationTotals({
    itemPrices,
    basicPrice: q.basicPrice,
    discount: q.discount,
    sgstPercent: q.sgstPercent,
    cgstPercent: q.cgstPercent,
    igstPercent: q.igstPercent,
    freight: q.freight,
    otherCharges: q.otherCharges,
    price: q.price,
  });
  const price =
    totals.total > 0 ? totals.total : Math.max(0, Number(q.price) || 0);
  const paymentTerms = String(q.paymentTerms ?? "").trim();
  const warranty = String(q.warranty ?? "").trim();
  const taxes = String(q.taxes ?? "").trim();
  const transport = String(q.transport ?? "").trim();
  const otherTerms = String(q.otherTerms ?? "").trim();
  const termsAndConditions = buildQuotationTermsSummary({
    termsAndConditions: q.termsAndConditions,
    paymentTerms,
    warranty,
    taxes,
    transport,
    otherTerms,
  });

  return {
    id: typeof q.id === "string" && q.id.trim() ? q.id.trim() : crypto.randomUUID(),
    vendorName: String(q.vendorName ?? "").trim(),
    ...(q.vendorAddress?.trim() ? { vendorAddress: q.vendorAddress.trim() } : {}),
    ...(q.quotationNumber?.trim() ? { quotationNumber: q.quotationNumber.trim() } : {}),
    termsAndConditions,
    basicPrice: totals.basicPrice,
    discount: totals.discount,
    sgstPercent: totals.sgstPercent,
    cgstPercent: totals.cgstPercent,
    igstPercent: totals.igstPercent,
    freight: totals.freight,
    otherCharges: totals.otherCharges,
    price,
    expectedDeliveryDate: String(q.expectedDeliveryDate ?? "").trim(),
    ...(paymentTerms ? { paymentTerms } : {}),
    ...(warranty ? { warranty } : {}),
    ...(taxes ? { taxes } : {}),
    ...(transport ? { transport } : {}),
    ...(otherTerms ? { otherTerms } : {}),
    ...(itemPrices ? { itemPrices } : {}),
    ...(addedBy ? { addedBy } : q.addedBy ? { addedBy: q.addedBy } : {}),
  };
}

function cleanQuotations(raw: unknown): IndentQuotation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => normalizeQuotationEntry(entry as Partial<IndentQuotation>))
    .filter((q) => q.vendorName.length > 0);
}

function cleanPurchaseOrder(raw: unknown): IndentPurchaseOrder | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<IndentPurchaseOrder>;
  const rawItems = Array.isArray(p.items) ? p.items : [];
  const items: IndentPurchaseOrderItem[] = rawItems
    .map((entry, idx) => {
      const it = entry as Partial<IndentPurchaseOrderItem>;
      const qty = Number(it.qty) || 0;
      const rate = Number(it.rate) || 0;
      const value = Math.round(qty * rate * 100) / 100;
      return {
        id: typeof it.id === "string" && it.id.trim() ? it.id.trim() : crypto.randomUUID(),
        sNo: Number(it.sNo) > 0 ? Number(it.sNo) : idx + 1,
        description: String(it.description ?? "").trim(),
        itemSpecification: String(it.itemSpecification ?? "").trim(),
        uom: String(it.uom ?? "").trim() || "Nos",
        qty,
        rate,
        value,
        discountPercent: Number(it.discountPercent) || 0,
        sgst: Number(it.sgst) || 0,
        cgst: Number(it.cgst) || 0,
      };
    })
    .filter((it) => it.description.length > 0);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const basicPrice = round2(items.reduce((sum, it) => sum + it.value, 0));
  const computedItemDiscount = round2(
    items.reduce((sum, it) => sum + (it.value * it.discountPercent) / 100, 0)
  );
  const discount =
    typeof p.discount === "number" && Number.isFinite(p.discount) && p.discount >= 0
      ? round2(p.discount)
      : computedItemDiscount;
  const taxable = Math.max(0, round2(basicPrice - discount));
  const sgstPercent = Number(p.sgstPercent) || 0;
  const cgstPercent = Number(p.cgstPercent) || 0;
  const igstPercent = Number(p.igstPercent) || 0;
  const itemSgstSum = round2(items.reduce((sum, it) => sum + it.sgst, 0));
  const itemCgstSum = round2(items.reduce((sum, it) => sum + it.cgst, 0));
  const sgstAmount = sgstPercent > 0 ? round2((taxable * sgstPercent) / 100) : itemSgstSum;
  const cgstAmount = cgstPercent > 0 ? round2((taxable * cgstPercent) / 100) : itemCgstSum;
  const igstAmount = igstPercent > 0 ? round2((taxable * igstPercent) / 100) : 0;
  const freight = Number(p.freight) || 0;
  const otherCharges = Number(p.otherCharges) || 0;
  const netWorth = round2(taxable + sgstAmount + cgstAmount + igstAmount + freight + otherCharges);
  const rupeesInWords = String(p.rupeesInWords ?? "").trim() || numberToIndianRupeesWords(netWorth);

  const terms = (p.termsAndConditions ?? {}) as Partial<IndentPurchaseOrder["termsAndConditions"]>;

  return {
    address: String(p.address ?? "").trim(),
    supplierAddress: String(p.supplierAddress ?? "").trim(),
    reqNoWithDate: String(p.reqNoWithDate ?? "").trim(),
    enqWithDate: String(p.enqWithDate ?? "").trim(),
    qutNoWithDate: String(p.qutNoWithDate ?? "").trim(),
    pqNoWithDate: String(p.pqNoWithDate ?? "").trim(),
    consigneeAddress: String(p.consigneeAddress ?? "").trim(),
    phNo: String(p.phNo ?? "").trim(),
    contactNo: String(p.contactNo ?? "").trim(),
    phNoAndContactNo:
      String(p.phNoAndContactNo ?? "").trim() ||
      [String(p.phNo ?? "").trim(), String(p.contactNo ?? "").trim()].filter(Boolean).join(" / "),
    items,
    rupeesInWords,
    basicPrice,
    discount,
    sgstPercent,
    cgstPercent,
    igstPercent,
    sgstAmount,
    cgstAmount,
    igstAmount,
    freight,
    otherCharges,
    netWorth,
    termsAndConditions: {
      usageAt: String(terms.usageAt ?? "").trim(),
      paymentTerms: String(terms.paymentTerms ?? "").trim(),
      deliveryPeriod: String(terms.deliveryPeriod ?? "").trim(),
      warranty: String(terms.warranty ?? "").trim(),
      taxes: String(terms.taxes ?? "").trim(),
      transport: String(terms.transport ?? "").trim(),
      otherTerms: String(terms.otherTerms ?? "").trim(),
    },
  };
}

function cleanGrnDetails(raw: unknown): IndentGrnDetails | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const g = raw as Partial<IndentGrnDetails>;
  const rawItems = Array.isArray(g.items) ? g.items : [];
  const items: IndentGrnItem[] = rawItems
    .map((entry, idx) => {
      const it = entry as Partial<IndentGrnItem>;
      const dcQty = Number(it.dcQty) || 0;
      const receivedQty = Number(it.receivedQty) || 0;
      const acceptedQty = Number(it.acceptedQty) || 0;
      const unitPrice = Number(it.unitPrice) || 0;
      const value = Math.round(acceptedQty * unitPrice * 100) / 100;
      return {
        id: typeof it.id === "string" && it.id.trim() ? it.id.trim() : crypto.randomUUID(),
        sNo: Number(it.sNo) > 0 ? Number(it.sNo) : idx + 1,
        itemCode: String(it.itemCode ?? "").trim(),
        itemName: String(it.itemName ?? "").trim(),
        itemSpecification: String(it.itemSpecification ?? "").trim(),
        uom: String(it.uom ?? "").trim() || "Nos",
        dcQty,
        receivedQty,
        acceptedQty,
        unitPrice,
        value,
      };
    })
    .filter((it) => it.itemName.length > 0);

  const gross = Math.round(items.reduce((sum, it) => sum + it.value, 0) * 100) / 100;
  const discount = Number(g.discount) || 0;
  const sgst = Number(g.sgst) || 0;
  const cgst = Number(g.cgst) || 0;
  const igst = Number(g.igst) || 0;
  const otherCharges = Number(g.otherCharges) || 0;
  const freight = Number(g.freight) || 0;
  const roundoff = Number(g.roundoff) || 0;
  const grandTotal =
    Math.round((gross - discount + sgst + cgst + igst + otherCharges + freight + roundoff) * 100) / 100;

  return {
    lrNo: String(g.lrNo ?? "").trim(),
    gpNo: String(g.gpNo ?? "").trim(),
    gpDt: String(g.gpDt ?? "").trim(),
    invoiceNo: String(g.invoiceNo ?? "").trim(),
    invoiceDt: String(g.invoiceDt ?? "").trim(),
    supplierAddress: String(g.supplierAddress ?? "").trim(),
    grnNo: String(g.grnNo ?? "").trim(),
    date: String(g.date ?? "").trim(),
    reqNoAndDt: String(g.reqNoAndDt ?? "").trim(),
    poNoAndDt: String(g.poNoAndDt ?? "").trim(),
    items,
    narration: String(g.narration ?? "").trim(),
    gross,
    discount,
    sgst,
    cgst,
    igst,
    otherCharges,
    freight,
    roundoff,
    grandTotal,
  };
}

async function notifyPrincipalAndVp(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  type: string,
  title: string,
  message: string,
  link: string
) {
  await Promise.all([
    notifyRole(db, collegeId, "PRINCIPAL", type, title, message, link),
    notifyRole(db, collegeId, "VICE_PRINCIPAL", type, title, message, link),
  ]);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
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
      .doc(id)
      .get();

    if (!snap.exists) {
      return NextResponse.json({ error: "Indent request not found" }, { status: 404 });
    }

    const req = { id: snap.id, ...snap.data() } as IndentRequest;

    if (session.role === "HOD" || session.role === "LIBRARY") {
      const depts = await raiserDepartments(db, session.collegeId, session);
      if (!depts.includes(req.department) && !(session.role === "HOD" && req.hodUid === session.uid)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else if (!isIndentVisibleToRole(req, session.role)) {
      return NextResponse.json(
        { error: "This indent has not been forwarded to your department yet." },
        { status: 403 }
      );
    }

    return NextResponse.json({ request: req }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests/[id] GET]", err);
    return NextResponse.json({ error: "Failed to load indent request" }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await requireCollegeContext(
      request,
      "HOD",
      "LIBRARY",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "MANAGEMENT",
      "PURCHASE_DEPT",
      "FINANCE",
      "SUPER_ADMIN"
    );
    const db = getAdminDb();
    const docRef = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("indentRequests")
      .doc(id);

    const snap = await docRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Indent request not found" }, { status: 404 });
    }

    const existing = { id: snap.id, ...snap.data() } as IndentRequest;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      remarks?: string;
      title?: string;
      category?: string;
      requestType?: string;
      items?: unknown;
      isEmergency?: boolean;
      emergencyReason?: string;
      quotations?: unknown;
      selectedQuotationId?: string;
      newQuotation?: Partial<IndentQuotation>;
      receiptUrl?: string;
      receiptFileName?: string;
      receiptAmount?: number;
      gatePassNumber?: string;
      gatePassDispatchDate?: string;
      gatePassSupplierName?: string;
      gatePassMaterialName?: string;
      gatePassQuantity?: string;
      gatePassVehicleNumber?: string;
      gatePassUnloadingPoint?: string;
      gatePassInTime?: string;
      gatePassOutTime?: string;
      gatePassRemarks?: string;
      gatePassUrl?: string;
      gatePassFileName?: string;
      purchaseOrder?: unknown;
      grnNumber?: string;
      grnMessage?: string;
      grnDetails?: unknown;
      grnUrl?: string;
      grnFileName?: string;
    };

    const action = String(body.action ?? "").trim();
    const remarks = String(body.remarks ?? "").trim();
    const now = new Date();
    const rawName = await resolveUserName(db, session.collegeId, session.uid);

    // Allow SUPER_ADMIN to operate at any workflow stage (matching GET + legacy indent route)
    // The Library follows its own indents exactly as an HOD follows a department's.
    let effectiveRole = session.role === "LIBRARY" ? "HOD" : session.role;
    if (effectiveRole === "SUPER_ADMIN") {
      if (
        !action ||
        action === "RESUBMIT" ||
        action === "MARK_RECEIVED" ||
        action === "MARK_INSTALLED" ||
        action === "MARK_DEMONSTRATED" ||
        action === "MARK_SATISFIED" ||
        action === "MARK_NOT_SATISFIED" ||
        action === "UPLOAD_GRN"
      ) {
        effectiveRole = "HOD";
      } else if (
        action === "ACCEPT" ||
        action === "SEND_TO_FINANCE" ||
        action === "SUBMIT_PO" ||
        action === "UPLOAD_RECEIPT" ||
        action === "ISSUE_GATE_PASS" ||
        ((action === "RETURN" || action === "REJECT") &&
          (existing.status === "PENDING_PURCHASE_REVIEW" ||
            existing.status === "PURCHASE_ACCEPTED" ||
            existing.status === "RETURNED_TO_PURCHASE"))
      ) {
        effectiveRole = "PURCHASE_DEPT";
      } else if (
        existing.status === "PENDING_MANAGEMENT_APPROVAL" &&
        (action === "APPROVE" || action === "RETURN" || action === "REJECT")
      ) {
        effectiveRole = "MANAGEMENT";
      } else if (
        action === "APPROVE" ||
        action === "APPROVE_PO" ||
        action === "RETURN_PO" ||
        ((action === "RETURN" || action === "REJECT") && existing.status === "PENDING_FINANCE_REVIEW")
      ) {
        effectiveRole = "FINANCE";
      } else {
        effectiveRole = "PRINCIPAL";
      }
    }

    // ─── HOD ──────────────────────────────────────────────────────────────────
    if (effectiveRole === "HOD") {
      if (session.role !== "SUPER_ADMIN") {
        const depts = await raiserDepartments(db, session.collegeId, session);
        if (!depts.includes(existing.department) && !(session.role === "HOD" && existing.hodUid === session.uid)) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }

      // Edit & resubmit returned indent
      if (!action || action === "RESUBMIT") {
        if (existing.status !== "RETURNED_TO_HOD") {
          return NextResponse.json(
            { error: "Only an indent returned to HOD can be edited and resubmitted." },
            { status: 400 }
          );
        }
        const title = String(body.title ?? existing.title).trim();
        const category = String(body.category ?? existing.category).trim();
        const requestType = (body.requestType ?? existing.requestType) as IndentRequestType;
        const isEmergency = body.isEmergency !== undefined ? body.isEmergency === true : !!existing.isEmergency;
        const emergencyReason =
          body.emergencyReason !== undefined
            ? String(body.emergencyReason).trim()
            : (existing.emergencyReason ?? "");
        const items = body.items !== undefined ? cleanItems(body.items) : existing.items;

        if (!title || !category || (requestType !== "GOODS" && requestType !== "NON_GOODS")) {
          return NextResponse.json({ error: "Valid title, category, and type are required." }, { status: 400 });
        }
        if (isEmergency && !emergencyReason) {
          return NextResponse.json(
            { error: "Emergency reason is required for an Emergency Budget Indent." },
            { status: 400 }
          );
        }
        if (items.length === 0 || items.some((i) => i.quantity <= 0 || i.estimatedUnitPrice < 0)) {
          return NextResponse.json({ error: "Provide at least one valid line item." }, { status: 400 });
        }

        const nextStatus: IndentStatus = "PENDING_PRINCIPAL_VERIFICATION";
        const collegeRef = db.collection("colleges").doc(session.collegeId);
        const guardRef = collegeRef.collection("indentQuotaGuards").doc(existing.department.replace(/\//g, "_"));

        await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(docRef);
          const fresh = freshSnap.data() as IndentRequest | undefined;
          if (!freshSnap.exists || fresh?.status !== "RETURNED_TO_HOD") {
            throw new ConflictError("Only an indent returned to HOD can be edited and resubmitted.");
          }

          let finalItems = items.map((it) => ({
            id: it.id,
            description: it.description,
            quantity: it.quantity,
            estimatedUnitPrice: it.estimatedUnitPrice,
          }));

          if (!isEmergency) {
            const [budgetReqSnap, financeBudgetSnap, indentSnap, _guardSnap] = await Promise.all([
              tx.get(collegeRef.collection("budgetRequests").where("status", "==", "FINANCE_APPROVED")),
              tx.get(collegeRef.collection("financeBudgets")),
              tx.get(collegeRef.collection("indentRequests")),
              tx.get(guardRef),
            ]);
            void _guardSnap;

            const approvedOptions = computeApprovedIndentItems({
              budgetRequests: budgetReqSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as BudgetRequest),
              financeBudgets: financeBudgetSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as FinanceBudget),
              indentRequests: indentSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as IndentRequest),
              departments: [existing.department],
              excludeIndentId: id,
            });
            const validation = validateIndentItemsAgainstBudget(items, requestType, approvedOptions);
            if (!validation.ok) {
              throw new ValidationError(validation.error);
            }
            finalItems = validation.items;
            tx.set(guardRef, { department: existing.department, updatedAt: now });
          }

          const history = [
            ...(fresh.history ?? []),
            {
              action: nextStatus,
              byRole: raiserRole(existing.department),
              byUid: session.uid,
              byName: rawName,
              at: now,
              ...(remarks ? { remarks } : {}),
            },
          ];

          tx.update(docRef, {
            title,
            category,
            requestType,
            isEmergency,
            ...(isEmergency ? { emergencyReason } : {}),
            items: finalItems,
            hodUid: session.uid,
            hodName: rawName,
            status: nextStatus,
            history,
            updatedAt: now,
          });
        });

        await notifyPrincipalAndVp(
          db,
          session.collegeId,
          "INDENT_RESUBMITTED",
          "Indent Resubmitted by HOD",
          `${rawName} (${existing.department}) revised and resubmitted "${title}" for verification.`,
          `/principal/indents/${id}`
        );

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      // Sequential Goods checkpoints
      if (action === "MARK_RECEIVED") {
        if (existing.requestType !== "GOODS" || existing.status !== "GATE_PASS_ISSUED") {
          return NextResponse.json(
            { error: "Goods can be marked Received only after the Gate Pass is issued." },
            { status: 400 }
          );
        }
        const nextStatus: IndentStatus = "GOODS_RECEIVED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: raiserRole(existing.department), byUid: session.uid, byName: rawName, at: now },
        ];
        await docRef.update({
          status: nextStatus,
          receivedAt: now,
          receivedBy: session.uid,
          receivedByName: rawName,
          history,
          updatedAt: now,
        });

        const msg = `${raiserTitle(existing.department)} ${rawName} (${existing.department}) marked "${existing.title}" as Goods Received.`;
        await Promise.all([
          notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_PROGRESS", "Goods Received by Department", msg, `/purchase/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_PROGRESS", "Goods Received by Department", msg, `/principal/indents/${id}`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "MARK_INSTALLED") {
        if (existing.requestType !== "GOODS" || existing.status !== "GOODS_RECEIVED") {
          return NextResponse.json(
            { error: "Goods can be marked Installed only after they are marked Received." },
            { status: 400 }
          );
        }
        const nextStatus: IndentStatus = "GOODS_INSTALLED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: raiserRole(existing.department), byUid: session.uid, byName: rawName, at: now },
        ];
        await docRef.update({
          status: nextStatus,
          installedAt: now,
          installedBy: session.uid,
          installedByName: rawName,
          history,
          updatedAt: now,
        });

        const msg = `${raiserTitle(existing.department)} ${rawName} (${existing.department}) marked "${existing.title}" as Installed.`;
        await Promise.all([
          notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_PROGRESS", "Goods Installed", msg, `/purchase/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_PROGRESS", "Goods Installed", msg, `/principal/indents/${id}`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "MARK_DEMONSTRATED") {
        if (existing.requestType !== "GOODS" || existing.status !== "GOODS_INSTALLED") {
          return NextResponse.json(
            { error: "Demonstration can be marked Done only after Goods are marked Installed." },
            { status: 400 }
          );
        }
        const nextStatus: IndentStatus = "DEMO_COMPLETED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: raiserRole(existing.department), byUid: session.uid, byName: rawName, at: now },
        ];
        await docRef.update({
          status: nextStatus,
          demonstratedAt: now,
          demonstratedBy: session.uid,
          demonstratedByName: rawName,
          history,
          updatedAt: now,
        });

        const msg = `${raiserTitle(existing.department)} ${rawName} (${existing.department}) marked Demonstration Completed for "${existing.title}".`;
        await Promise.all([
          notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_PROGRESS", "Demonstration Completed", msg, `/purchase/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_PROGRESS", "Demonstration Completed", msg, `/principal/indents/${id}`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "MARK_SATISFIED") {
        const validGoods = existing.requestType === "GOODS" && (existing.status === "DEMO_COMPLETED" || existing.status === "NOT_SATISFIED");
        const validNonGoods = existing.requestType === "NON_GOODS" && (existing.status === "APPROVED" || existing.status === "NOT_SATISFIED");
        if (!validGoods && !validNonGoods) {
          return NextResponse.json(
            { error: "Cannot mark Satisfied in the current indent stage." },
            { status: 400 }
          );
        }
        const nextStatus: IndentStatus = "AWAITING_GRN";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: raiserRole(existing.department),
            byUid: session.uid,
            byName: rawName,
            at: now,
            ...(remarks ? { remarks } : {}),
          },
        ];
        await docRef.update({
          status: nextStatus,
          satisfactionStatus: "SATISFIED",
          satisfiedAt: now,
          satisfiedBy: session.uid,
          satisfiedByName: rawName,
          history,
          updatedAt: now,
        });

        const msg = `${raiserTitle(existing.department)} ${rawName} (${existing.department}) marked "${existing.title}" as Satisfied and is preparing the GRN.`;
        await Promise.all([
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_SATISFIED", "Department Satisfied - Awaiting GRN", msg, `/principal/indents/${id}`),
          existing.requestType === "GOODS"
            ? notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_SATISFIED", "Department Satisfied", msg, `/purchase/indents/${id}`)
            : notifyRole(db, session.collegeId, "FINANCE", "INDENT_SATISFIED", "Department Satisfied", msg, `/finance/indent-approvals`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "MARK_NOT_SATISFIED") {
        const validGoods = existing.requestType === "GOODS" && (existing.status === "DEMO_COMPLETED" || existing.status === "NOT_SATISFIED");
        const validNonGoods = existing.requestType === "NON_GOODS" && (existing.status === "APPROVED" || existing.status === "NOT_SATISFIED");
        if (!validGoods && !validNonGoods) {
          return NextResponse.json(
            { error: "Cannot mark Not Satisfied in the current indent stage." },
            { status: 400 }
          );
        }
        if (!remarks) {
          return NextResponse.json(
            { error: "Enter a reason explaining why you are not satisfied." },
            { status: 400 }
          );
        }
        const nextStatus: IndentStatus = "NOT_SATISFIED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: raiserRole(existing.department), byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({
          status: nextStatus,
          satisfactionStatus: "NOT_SATISFIED",
          notSatisfiedReason: remarks,
          notSatisfiedAt: now,
          notSatisfiedBy: session.uid,
          notSatisfiedByName: rawName,
          history,
          updatedAt: now,
        });

        const msg = `${raiserTitle(existing.department)} ${rawName} (${existing.department}) marked "${existing.title}" Not Satisfied: ${remarks}`;
        await Promise.all([
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_NOT_SATISFIED", "Indent Marked Not Satisfied", msg, `/principal/indents/${id}`),
          existing.requestType === "GOODS"
            ? notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_NOT_SATISFIED", "Indent Marked Not Satisfied", msg, `/purchase/indents/${id}`)
            : notifyRole(db, session.collegeId, "FINANCE", "INDENT_NOT_SATISFIED", "Indent Marked Not Satisfied", msg, `/finance/indent-approvals`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "UPLOAD_GRN") {
        if (existing.status !== "AWAITING_GRN") {
          return NextResponse.json(
            { error: "Mark the indent Satisfied before preparing the GRN." },
            { status: 400 }
          );
        }
        const grnDetails = cleanGrnDetails(body.grnDetails);
        const grnNumber = grnDetails?.grnNo || String(body.grnNumber ?? "").trim();
        const grnMessage = grnDetails?.narration || String(body.grnMessage ?? "").trim();
        const grnUrl = typeof body.grnUrl === "string" && body.grnUrl.trim() ? body.grnUrl.trim() : undefined;
        const grnFileName = typeof body.grnFileName === "string" && body.grnFileName.trim() ? body.grnFileName.trim() : undefined;

        if (!grnNumber || !grnMessage) {
          return NextResponse.json({ error: "GRN No. and Narration are required." }, { status: 400 });
        }
        if (grnDetails && grnDetails.items.length === 0) {
          return NextResponse.json({ error: "Add at least one item row in the GRN." }, { status: 400 });
        }
        if (
          grnDetails &&
          grnDetails.items.some(
            (it) => it.dcQty < 0 || it.receivedQty < 0 || it.acceptedQty < 0 || it.unitPrice < 0
          )
        ) {
          return NextResponse.json(
            { error: "Quantities and unit prices in GRN cannot be negative." },
            { status: 400 }
          );
        }

        const nextStatus: IndentStatus = "GRN_PENDING_PRINCIPAL";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: raiserRole(existing.department),
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks: `GRN #${grnNumber}${
              grnDetails ? ` · Grand Total ${formatCurrency(grnDetails.grandTotal)}` : ""
            }: ${grnMessage}`,
          },
        ];

        await docRef.update({
          status: nextStatus,
          grnNumber,
          grnMessage,
          ...(grnDetails ? { grnDetails } : {}),
          ...(grnUrl ? { grnUrl, grnFileName: grnFileName ?? "grn.pdf" } : {}),
          grnUploadedBy: session.uid,
          grnUploadedByName: rawName,
          grnUploadedAt: now,
          history,
          updatedAt: now,
        });

        await notifyPrincipalAndVp(
          db,
          session.collegeId,
          "INDENT_GRN_SUBMITTED",
          "GRN Submitted for Acceptance",
          `${raiserTitle(existing.department)} ${rawName} (${existing.department}) prepared GRN #${grnNumber} for "${existing.title}".`,
          `/principal/indents/${id}`
        );

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      return NextResponse.json({ error: "Invalid HOD action" }, { status: 400 });
    }

    // ─── PRINCIPAL / VICE_PRINCIPAL ───────────────────────────────────────────
    if (effectiveRole === "PRINCIPAL" || effectiveRole === "VICE_PRINCIPAL") {
      const actorRole = effectiveRole === "VICE_PRINCIPAL" ? ("VICE_PRINCIPAL" as const) : ("PRINCIPAL" as const);
      const actorName = actingName(session, rawName);

      if (action === "VERIFY" || action === "ACCEPT" || action === "RESEND") {
        const canVerify = existing.status === "PENDING_PRINCIPAL_VERIFICATION" || existing.status === "RETURNED_TO_PRINCIPAL";
        if (!canVerify) {
          return NextResponse.json(
            { error: "Indent is not awaiting Principal / VP review." },
            { status: 400 }
          );
        }

        const nextTitle = body.title ? String(body.title).trim() : existing.title;
        const nextItems = body.items !== undefined ? cleanItems(body.items) : existing.items;
        if (!nextTitle || nextItems.length === 0 || nextItems.some((i) => i.quantity <= 0 || i.estimatedUnitPrice < 0)) {
          return NextResponse.json({ error: "Valid title and line items are required." }, { status: 400 });
        }

        const alreadyApprovedByMgmt =
          !!existing.managementApprovedAt ||
          (existing.history ?? []).some(
            (h) => h.action === "PENDING_PURCHASE_REVIEW" || h.action === "PENDING_FINANCE_REVIEW"
          );
        const sendToManagement = !!existing.isEmergency && !alreadyApprovedByMgmt;

        const nextStatus: IndentStatus = sendToManagement
          ? "PENDING_MANAGEMENT_APPROVAL"
          : existing.requestType === "GOODS"
            ? "PENDING_PURCHASE_REVIEW"
            : "PENDING_FINANCE_REVIEW";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: actorRole,
            byUid: session.uid,
            byName: actorName,
            at: now,
            ...(remarks ? { remarks } : {}),
          },
        ];

        await docRef.update({
          title: nextTitle,
          items: nextItems,
          status: nextStatus,
          history,
          updatedAt: now,
        });

        const totalStr = formatCurrency(indentItemsTotal(nextItems));
        if (sendToManagement) {
          await notify(
            db,
            session.collegeId,
            existing.hodUid,
            "INDENT_VERIFIED",
            "Emergency Indent Forwarded to Management",
            `${actorName} accepted emergency indent "${nextTitle}" and sent it to Management for approval.`,
            `${raiserBase(existing.department)}/indents/${id}`
          );
        } else {
          if (existing.requestType === "GOODS") {
            await notifyRole(
              db,
              session.collegeId,
              "PURCHASE_DEPT",
              "INDENT_FORWARDED_TO_PURCHASE",
              "Indent Verified by Principal",
              `${actorName} verified Goods indent "${nextTitle}" (${existing.department}, ${totalStr}) for Purchase Dept review.`,
              `/purchase/indents/${id}`
            );
          } else {
            await notifyRole(
              db,
              session.collegeId,
              "FINANCE",
              "INDENT_FORWARDED_TO_FINANCE",
              "Non-Goods Indent Verified by Principal",
              `${actorName} verified Non-Goods indent "${nextTitle}" (${existing.department}, ${totalStr}) for Finance payment approval.`,
              `/finance/indent-approvals`
            );
          }

          await notify(
            db,
            session.collegeId,
            existing.hodUid,
            "INDENT_VERIFIED",
            "Indent Verified by Principal",
            `${actorName} accepted "${nextTitle}" and forwarded it to ${existing.requestType === "GOODS" ? "Purchase Department" : "Finance"}.`,
            `${raiserBase(existing.department)}/indents/${id}`
          );
        }

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN") {
        if (existing.status !== "PENDING_PRINCIPAL_VERIFICATION" && existing.status !== "RETURNED_TO_PRINCIPAL") {
          return NextResponse.json({ error: "Indent cannot be returned to HOD in this status." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when returning to HOD." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "RETURNED_TO_HOD";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: actorRole, byUid: session.uid, byName: actorName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });
        await notify(
          db,
          session.collegeId,
          existing.hodUid,
          "INDENT_RETURNED",
          "Indent Returned by Principal / VP",
          `${actorName} returned "${existing.title}" to you: ${remarks}`,
          `${raiserBase(existing.department)}/indents/${id}`
        );
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "REJECT") {
        if (existing.status !== "PENDING_PRINCIPAL_VERIFICATION" && existing.status !== "RETURNED_TO_PRINCIPAL") {
          return NextResponse.json({ error: "Indent cannot be rejected in this status." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when rejecting." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "PRINCIPAL_REJECTED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: actorRole, byUid: session.uid, byName: actorName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });
        await notify(
          db,
          session.collegeId,
          existing.hodUid,
          "INDENT_REJECTED",
          "Indent Cancelled by Principal / VP",
          `${actorName} cancelled "${existing.title}": ${remarks}`,
          `${raiserBase(existing.department)}/indents/${id}`
        );
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "APPROVE_GRN") {
        if (existing.status !== "GRN_PENDING_PRINCIPAL") {
          return NextResponse.json({ error: "No GRN is pending Principal acceptance." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "COMPLETED";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: actorRole,
            byUid: session.uid,
            byName: actorName,
            at: now,
            ...(remarks ? { remarks } : {}),
          },
        ];
        await docRef.update({
          status: nextStatus,
          grnAcceptedBy: session.uid,
          grnAcceptedByName: actorName,
          grnAcceptedAt: now,
          history,
          updatedAt: now,
        });

        const msg = `${actorName} accepted GRN #${existing.grnNumber ?? ""} for "${existing.title}" (${existing.department}). Indent is now Completed.`;
        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_COMPLETED", "GRN Accepted & Indent Completed", msg, `${raiserBase(existing.department)}/indents/${id}`),
          existing.requestType === "GOODS"
            ? notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_COMPLETED", "Department GRN Accepted & Satisfied", msg, `/purchase/indents/${id}`)
            : notifyRole(db, session.collegeId, "FINANCE", "INDENT_COMPLETED", "Department GRN Accepted & Completed", msg, `/finance/indent-approvals`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN_GRN") {
        if (existing.status !== "GRN_PENDING_PRINCIPAL") {
          return NextResponse.json({ error: "No GRN is pending Principal review." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when returning a GRN." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "AWAITING_GRN";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: actorRole, byUid: session.uid, byName: actorName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });
        await notify(
          db,
          session.collegeId,
          existing.hodUid,
          "INDENT_GRN_RETURNED",
          "GRN Returned for Revision",
          `${actorName} returned the GRN for "${existing.title}": ${remarks}`,
          `${raiserBase(existing.department)}/indents/${id}`
        );
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      return NextResponse.json({ error: "Invalid Principal action" }, { status: 400 });
    }

    // ─── MANAGEMENT (Emergency Budget Indents only) ───────────────────────────
    if (effectiveRole === "MANAGEMENT") {
      if (!existing.isEmergency || existing.status !== "PENDING_MANAGEMENT_APPROVAL") {
        return NextResponse.json(
          { error: "Indent is not an Emergency Indent awaiting Management approval." },
          { status: 400 }
        );
      }

      if (action === "APPROVE") {
        const nextStatus: IndentStatus =
          existing.requestType === "GOODS" ? "PENDING_PURCHASE_REVIEW" : "PENDING_FINANCE_REVIEW";

        await db.runTransaction(async (tx) => {
          const curSnap = await tx.get(docRef);
          const cur = curSnap.data() as IndentRequest | undefined;
          if (!curSnap.exists || cur?.status !== "PENDING_MANAGEMENT_APPROVAL") {
            throw new ConflictError("Emergency indent is no longer pending Management approval.");
          }
          const history = [
            ...(cur.history ?? []),
            {
              action: nextStatus,
              byRole: "MANAGEMENT" as const,
              byUid: session.uid,
              byName: rawName,
              at: now,
              ...(remarks ? { remarks } : {}),
            },
          ];
          tx.update(docRef, {
            status: nextStatus,
            managementApprovedBy: session.uid,
            managementApprovedByName: rawName,
            managementApprovedAt: now,
            history,
            updatedAt: now,
          });
        });

        const totalStr = formatCurrency(indentItemsTotal(existing.items));
        if (existing.requestType === "GOODS") {
          await notifyRole(
            db,
            session.collegeId,
            "PURCHASE_DEPT",
            "INDENT_FORWARDED_TO_PURCHASE",
            "Emergency Goods Indent Approved by Management",
            `${rawName} (Management) approved emergency Goods indent "${existing.title}" (${existing.department}, ${totalStr}) for Purchase Dept quotations.`,
            `/purchase/indents/${id}`
          );
        } else {
          await notifyRole(
            db,
            session.collegeId,
            "FINANCE",
            "INDENT_FORWARDED_TO_FINANCE",
            "Emergency Non-Goods Indent Approved by Management",
            `${rawName} (Management) approved emergency Non-Goods indent "${existing.title}" (${existing.department}, ${totalStr}) for Finance clearance.`,
            `/finance/indent-approvals`
          );
        }

        await Promise.all([
          notify(
            db,
            session.collegeId,
            existing.hodUid,
            "INDENT_VERIFIED",
            "Emergency Indent Approved by Management",
            `${rawName} approved your emergency indent "${existing.title}" and forwarded it to ${existing.requestType === "GOODS" ? "Purchase Department" : "Finance"}.`,
            `${raiserBase(existing.department)}/indents/${id}`
          ),
          notifyPrincipalAndVp(
            db,
            session.collegeId,
            "INDENT_VERIFIED",
            "Emergency Indent Approved by Management",
            `${rawName} approved emergency indent "${existing.title}" (${existing.department}).`,
            `/principal/indents/${id}`
          ),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN") {
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when returning to Principal / VP." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "RETURNED_TO_PRINCIPAL";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "MANAGEMENT" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });
        await Promise.all([
          notifyPrincipalAndVp(
            db,
            session.collegeId,
            "INDENT_RETURNED",
            "Emergency Indent Returned by Management",
            `${rawName} returned emergency indent "${existing.title}" to Principal / VP: ${remarks}`,
            `/principal/indents/${id}`
          ),
          notify(
            db,
            session.collegeId,
            existing.hodUid,
            "INDENT_RETURNED",
            "Emergency Indent Returned by Management",
            `${rawName} returned "${existing.title}" to Principal / VP: ${remarks}`,
            `${raiserBase(existing.department)}/indents/${id}`
          ),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "REJECT") {
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when rejecting." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "MANAGEMENT_REJECTED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "MANAGEMENT" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });
        await Promise.all([
          notify(
            db,
            session.collegeId,
            existing.hodUid,
            "INDENT_REJECTED",
            "Emergency Indent Rejected by Management",
            `${rawName} rejected emergency indent "${existing.title}": ${remarks}`,
            `${raiserBase(existing.department)}/indents/${id}`
          ),
          notifyPrincipalAndVp(
            db,
            session.collegeId,
            "INDENT_REJECTED",
            "Emergency Indent Rejected by Management",
            `${rawName} rejected emergency indent "${existing.title}": ${remarks}`,
            `/principal/indents/${id}`
          ),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      return NextResponse.json({ error: "Invalid Management action" }, { status: 400 });
    }

    // ─── PURCHASE_DEPT ────────────────────────────────────────────────────────
    if (effectiveRole === "PURCHASE_DEPT") {
      if (existing.requestType !== "GOODS") {
        return NextResponse.json({ error: "Purchase Department handles Goods indents only." }, { status: 400 });
      }

      if (action === "ACCEPT") {
        if (existing.status !== "PENDING_PURCHASE_REVIEW") {
          return NextResponse.json({ error: "Indent is not awaiting Purchase verification." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "PURCHASE_ACCEPTED";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "PURCHASE_DEPT" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            ...(remarks ? { remarks } : {}),
          },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });

        const msg = `Purchase Dept (${rawName}) verified and accepted "${existing.title}". Quotations are being collected.`;
        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_ACCEPTED_PURCHASE", "Accepted by Purchase Dept", msg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_ACCEPTED_PURCHASE", "Accepted by Purchase Dept", msg, `/principal/indents/${id}`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "REJECT") {
        const canReject =
          existing.status === "PENDING_PURCHASE_REVIEW" ||
          existing.status === "PURCHASE_ACCEPTED" ||
          existing.status === "RETURNED_TO_PURCHASE";
        if (!canReject) {
          return NextResponse.json({ error: "Cannot reject indent in this status." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when rejecting." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "REJECTED_BY_PURCHASE";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "PURCHASE_DEPT" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });

        const msg = `Purchase Dept (${rawName}) rejected "${existing.title}": ${remarks}`;
        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_REJECTED_PURCHASE", "Rejected by Purchase Dept", msg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_REJECTED_PURCHASE", "Rejected by Purchase Dept", msg, `/principal/indents/${id}`),
        ]);
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN") {
        const canReturn =
          existing.status === "PENDING_PURCHASE_REVIEW" ||
          existing.status === "PURCHASE_ACCEPTED" ||
          existing.status === "RETURNED_TO_PURCHASE";
        if (!canReturn) {
          return NextResponse.json({ error: "Cannot return indent to Principal/VP in this status." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Reason is required when returning to Principal / VP." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "RETURNED_TO_PRINCIPAL";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "PURCHASE_DEPT" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });

        await notifyPrincipalAndVp(
          db,
          session.collegeId,
          "INDENT_RETURNED_TO_PRINCIPAL",
          "Indent Returned by Purchase Dept",
          `Purchase Dept (${rawName}) returned "${existing.title}" (${existing.department}) to Principal / VP: ${remarks}`,
          `/principal/indents/${id}`
        );
        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "SEND_TO_FINANCE") {
        if (existing.status !== "PURCHASE_ACCEPTED" && existing.status !== "RETURNED_TO_PURCHASE") {
          return NextResponse.json(
            { error: "Accept the indent first (or revise from Finance return) before sending quotations." },
            { status: 400 }
          );
        }
        const quotations = cleanQuotations(body.quotations);
        const selectedQuotationId = String(body.selectedQuotationId ?? "").trim();

        if (quotations.length < 3) {
          return NextResponse.json({ error: "Attach at least 3 vendor quotations before sending to Finance." }, { status: 400 });
        }
        if (quotations.some((q) => !q.termsAndConditions || q.price <= 0 || !q.expectedDeliveryDate)) {
          return NextResponse.json(
            { error: "Each quotation requires vendor name, terms, price > 0, and expected delivery date." },
            { status: 400 }
          );
        }
        const selected = quotations.find((q) => q.id === selectedQuotationId);
        if (!selected) {
          return NextResponse.json({ error: "Select the recommended vendor quotation." }, { status: 400 });
        }

        const nextStatus: IndentStatus = "PENDING_FINANCE_REVIEW";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "PURCHASE_DEPT" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks: `Recommended ${selected.vendorName} (${formatCurrency(selected.price)})`,
          },
        ];

        await docRef.update({
          quotations,
          selectedQuotationId,
          status: nextStatus,
          history,
          updatedAt: now,
        });

        await Promise.all([
          notifyRole(
            db,
            session.collegeId,
            "FINANCE",
            "INDENT_FORWARDED_TO_FINANCE",
            "Quotations Ready for Finance Approval",
            `Purchase Dept (${rawName}) sent ${quotations.length} quotations for "${existing.title}" (${existing.department}). Recommended: ${selected.vendorName} (${formatCurrency(selected.price)}).`,
            `/finance/indent-approvals`
          ),
          notifyPrincipalAndVp(
            db,
            session.collegeId,
            "INDENT_FORWARDED_TO_FINANCE",
            "Quotations Forwarded to Finance",
            `Purchase Dept sent quotations for "${existing.title}" to Finance.`,
            `/principal/indents/${id}`
          ),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "SUBMIT_PO") {
        const canSubmitPo =
          existing.status === "APPROVED" ||
          existing.status === "PO_RETURNED_TO_PURCHASE" ||
          existing.status === "GOODS_PURCHASED";
        if (!canSubmitPo) {
          return NextResponse.json(
            { error: "Purchase Order can be submitted after Finance approves quotations or returns the PO." },
            { status: 400 }
          );
        }

        const purchaseOrder = cleanPurchaseOrder(body.purchaseOrder);
        if (
          !purchaseOrder ||
          !purchaseOrder.address ||
          !purchaseOrder.supplierAddress ||
          !purchaseOrder.reqNoWithDate ||
          !purchaseOrder.pqNoWithDate ||
          (!purchaseOrder.phNo && !purchaseOrder.contactNo && !purchaseOrder.phNoAndContactNo) ||
          purchaseOrder.items.length === 0
        ) {
          return NextResponse.json(
            {
              error:
                "Complete required Purchase Order fields: Address, Supplier Address, Req No. with Date, PQ No with Date, at least one of Ph No. or Contact No., and at least one item.",
            },
            { status: 400 }
          );
        }
        if (
          (purchaseOrder.phNo && !/^\d{10,12}$/.test(purchaseOrder.phNo)) ||
          (purchaseOrder.contactNo && !/^\d{10}$/.test(purchaseOrder.contactNo))
        ) {
          return NextResponse.json(
            { error: "Ph No. must be 10–12 digits and Contact No. must be 10 digits (numbers only)." },
            { status: 400 }
          );
        }

        const nextStatus: IndentStatus = "PO_PENDING_FINANCE";
        const selectedQuotation = (existing.quotations ?? []).find(
          (q) => q.id === existing.selectedQuotationId
        );
        const poToSave: IndentPurchaseOrder = {
          ...purchaseOrder,
          ...(purchaseOrder.selectedQuotation ?? selectedQuotation
            ? { selectedQuotation: purchaseOrder.selectedQuotation ?? selectedQuotation }
            : {}),
        };
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "PURCHASE_DEPT" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks: `PO ${poToSave.pqNoWithDate} (${formatCurrency(poToSave.netWorth)}) submitted to Finance`,
          },
        ];

        await docRef.update({
          status: nextStatus,
          purchaseOrder: poToSave,
          poSubmittedAt: now,
          poSubmittedBy: session.uid,
          poSubmittedByName: rawName,
          poReturnedReason: "",
          history,
          updatedAt: now,
        });

        await notifyRole(
          db,
          session.collegeId,
          "FINANCE",
          "INDENT_PO_SUBMITTED",
          "Purchase Order Awaiting Finance Acceptance",
          `Purchase Dept (${rawName}) submitted PO ${purchaseOrder.pqNoWithDate} (${formatCurrency(purchaseOrder.netWorth)}) for "${existing.title}" (${existing.department}).`,
          `/finance/indent-approvals`
        );

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "UPLOAD_RECEIPT") {
        const receiptUrl = String(body.receiptUrl ?? "").trim();
        const receiptFileName = String(body.receiptFileName ?? "").trim() || "receipt.pdf";
        if (!receiptUrl) {
          return NextResponse.json({ error: "Upload the purchase bill/receipt first." }, { status: 400 });
        }

        const selectedQuote = (existing.quotations ?? []).find((q) => q.id === existing.selectedQuotationId);
        const defaultAmount =
          existing.purchaseOrder?.netWorth ?? selectedQuote?.price ?? indentItemsTotal(existing.items);
        const receiptAmount =
          typeof body.receiptAmount === "number" && body.receiptAmount >= 0
            ? body.receiptAmount
            : defaultAmount;

        await db.runTransaction(async (tx) => {
          const curSnap = await tx.get(docRef);
          if (!curSnap.exists) throw new Error("NOT_FOUND");
          const cur = curSnap.data() as IndentRequest;
          if (cur.status !== "APPROVED" && cur.status !== "PO_APPROVED") {
            throw new ConflictError("Indent must be Finance Approved before uploading purchase receipt.");
          }

          const receiptRef = db
            .collection("colleges")
            .doc(session.collegeId)
            .collection("financeReceipts")
            .doc();

          tx.set(receiptRef, {
            collegeId: session.collegeId,
            relatedType: "INDENT",
            relatedId: id,
            amount: receiptAmount,
            description: `Indent purchase bill: ${cur.title} (${cur.department})`,
            fileUrl: receiptUrl,
            verified: false,
            createdBy: session.uid,
            createdByName: rawName,
            createdAt: now,
            updatedAt: now,
          });

          const auditRef = db
            .collection("colleges")
            .doc(session.collegeId)
            .collection("financeAuditLogs")
            .doc();

          tx.set(auditRef, {
            collegeId: session.collegeId,
            action: "RECEIPT_RECORDED",
            performedBy: session.uid,
            performedByName: rawName,
            targetId: receiptRef.id,
            details: { indentId: id, title: cur.title, amount: receiptAmount },
            timestamp: now,
          });

          const nextStatus: IndentStatus = "GOODS_PURCHASED";
          const history = [
            ...(cur.history ?? []),
            {
              action: nextStatus,
              byRole: "PURCHASE_DEPT" as const,
              byUid: session.uid,
              byName: rawName,
              at: now,
              remarks: `Receipt uploaded (${formatCurrency(receiptAmount)})`,
            },
          ];

          tx.update(docRef, {
            status: nextStatus,
            receiptUrl,
            receiptFileName,
            receiptAmount,
            receiptUploadedBy: session.uid,
            receiptUploadedByName: rawName,
            receiptUploadedAt: now,
            history,
            updatedAt: now,
          });
        });

        const msg = `Purchase Dept (${rawName}) uploaded the bill for "${existing.title}" (${formatCurrency(receiptAmount)}).`;
        await Promise.all([
          notifyRole(db, session.collegeId, "FINANCE", "INDENT_RECEIPT_UPLOADED", "Purchase Receipt Uploaded", msg, `/finance/receipts`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_RECEIPT_UPLOADED", "Purchase Receipt Uploaded", msg, `/principal/indents/${id}`),
          notify(db, session.collegeId, existing.hodUid, "INDENT_RECEIPT_UPLOADED", "Purchase Receipt Uploaded", msg, `${raiserBase(existing.department)}/indents/${id}`),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "ISSUE_GATE_PASS") {
        const canIssueGp =
          (existing.status === "GOODS_PURCHASED" && !!existing.poApprovedAt) ||
          (existing.status === "PO_APPROVED" && !!existing.receiptUrl);
        if (!canIssueGp) {
          return NextResponse.json(
            { error: "Approve Purchase Order and upload the Purchase Receipt before preparing the Gate Pass." },
            { status: 400 }
          );
        }
        const gatePassNumber = String(body.gatePassNumber ?? "").trim();
        const gatePassDispatchDate =
          String(body.gatePassDispatchDate ?? "").trim() || now.toISOString().slice(0, 10);
        const gatePassSupplierName = String(body.gatePassSupplierName ?? "").trim();
        const gatePassMaterialName = String(body.gatePassMaterialName ?? "").trim();
        const gatePassQuantity = String(body.gatePassQuantity ?? "").trim();
        const gatePassVehicleNumber = String(body.gatePassVehicleNumber ?? "").trim();
        const gatePassUnloadingPoint = String(body.gatePassUnloadingPoint ?? "").trim();
        const gatePassInTime = String(body.gatePassInTime ?? "").trim();
        const gatePassOutTime = String(body.gatePassOutTime ?? "").trim();
        const gatePassRemarks = String(body.gatePassRemarks ?? "").trim();
        const gatePassUrl =
          typeof body.gatePassUrl === "string" && body.gatePassUrl.trim() ? body.gatePassUrl.trim() : undefined;
        const gatePassFileName =
          typeof body.gatePassFileName === "string" && body.gatePassFileName.trim()
            ? body.gatePassFileName.trim()
            : undefined;
        const purchaseOrder = cleanPurchaseOrder(body.purchaseOrder);
        const receiptUrl = typeof body.receiptUrl === "string" && body.receiptUrl.trim() ? body.receiptUrl.trim() : undefined;
        const receiptFileName =
          typeof body.receiptFileName === "string" && body.receiptFileName.trim()
            ? body.receiptFileName.trim()
            : "receipt.pdf";
        const selectedQuote = (existing.quotations ?? []).find((q) => q.id === existing.selectedQuotationId);
        const receiptAmount =
          typeof body.receiptAmount === "number" && body.receiptAmount >= 0
            ? body.receiptAmount
            : existing.purchaseOrder?.netWorth ?? selectedQuote?.price ?? indentItemsTotal(existing.items);

        if (
          !gatePassNumber ||
          !gatePassSupplierName ||
          !gatePassMaterialName ||
          !gatePassQuantity ||
          !gatePassVehicleNumber ||
          !gatePassUnloadingPoint
        ) {
          return NextResponse.json(
            { error: "Sl. No., Supplier, Material, Quantity, Vehicle Number, and Unloading Point are required." },
            { status: 400 }
          );
        }

        const nextStatus: IndentStatus = "GATE_PASS_ISSUED";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "PURCHASE_DEPT" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks: `Gate Pass Sl. No. ${gatePassNumber} · ${gatePassSupplierName} · ${gatePassMaterialName} (Qty: ${gatePassQuantity}) · Vehicle ${gatePassVehicleNumber} → ${gatePassUnloadingPoint}${gatePassRemarks ? ` — ${gatePassRemarks}` : ""}`,
          },
        ];

        await db.runTransaction(async (tx) => {
          const curSnap = await tx.get(docRef);
          if (!curSnap.exists) throw new Error("NOT_FOUND");
          const cur = curSnap.data() as IndentRequest;
          const canIssueGpTx =
            (cur.status === "GOODS_PURCHASED" && !!cur.poApprovedAt) ||
            (cur.status === "PO_APPROVED" && !!cur.receiptUrl);
          if (!canIssueGpTx) {
            throw new ConflictError("Approve Purchase Order and upload the Purchase Receipt before issuing the Gate Pass.");
          }

          if (receiptUrl && !cur.receiptUrl) {
            const receiptRef = db
              .collection("colleges")
              .doc(session.collegeId)
              .collection("financeReceipts")
              .doc();

            tx.set(receiptRef, {
              collegeId: session.collegeId,
              relatedType: "INDENT",
              relatedId: id,
              amount: receiptAmount,
              description: `Indent purchase bill: ${cur.title} (${cur.department})`,
              fileUrl: receiptUrl,
              verified: false,
              createdBy: session.uid,
              createdByName: rawName,
              createdAt: now,
              updatedAt: now,
            });

            const auditRef = db
              .collection("colleges")
              .doc(session.collegeId)
              .collection("financeAuditLogs")
              .doc();

            tx.set(auditRef, {
              collegeId: session.collegeId,
              action: "RECEIPT_RECORDED",
              performedBy: session.uid,
              performedByName: rawName,
              targetId: receiptRef.id,
              details: { indentId: id, title: cur.title, amount: receiptAmount },
              timestamp: now,
            });
          }

          tx.update(docRef, {
            status: nextStatus,
            gatePassNumber,
            gatePassDispatchDate,
            gatePassSupplierName,
            gatePassMaterialName,
            gatePassQuantity,
            gatePassVehicleNumber,
            gatePassUnloadingPoint,
            ...(purchaseOrder ? { purchaseOrder } : {}),
            ...(receiptUrl && !cur.receiptUrl
              ? {
                  receiptUrl,
                  receiptFileName,
                  receiptAmount,
                  receiptUploadedBy: session.uid,
                  receiptUploadedByName: rawName,
                  receiptUploadedAt: now,
                }
              : {}),
            ...(gatePassInTime ? { gatePassInTime } : {}),
            ...(gatePassOutTime ? { gatePassOutTime } : {}),
            ...(gatePassRemarks ? { gatePassRemarks } : {}),
            ...(gatePassUrl ? { gatePassUrl, gatePassFileName: gatePassFileName ?? "gate-pass.pdf" } : {}),
            gatePassIssuedBy: session.uid,
            gatePassIssuedByName: rawName,
            gatePassIssuedAt: now,
            history,
            updatedAt: now,
          });
        });

        const msg = `Purchase Dept issued Gate Pass #${gatePassNumber} for "${existing.title}" (${existing.department}). Track receipt and installation in your dashboard.`;
        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_GATE_PASS", "Gate Pass Issued - Goods Dispatched", msg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_GATE_PASS", "Gate Pass Issued", msg, `/principal/indents/${id}`),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      return NextResponse.json({ error: "Invalid Purchase Dept action" }, { status: 400 });
    }

    // ─── FINANCE ──────────────────────────────────────────────────────────────
    if (effectiveRole === "FINANCE") {
      if (action === "APPROVE") {
        let approvedAmount = 0;
        let paymentType: "VENDOR" | "STAFF_REIMBURSEMENT" = "VENDOR";

        await db.runTransaction(async (tx) => {
          const curSnap = await tx.get(docRef);
          if (!curSnap.exists) throw new Error("NOT_FOUND");
          const cur = curSnap.data() as IndentRequest;
          if (cur.status !== "PENDING_FINANCE_REVIEW") {
            throw new ConflictError("Indent is not awaiting Finance review.");
          }

          let nextQuotations = [...(cur.quotations ?? [])];
          let nextSelectedId = cur.selectedQuotationId;

          if (cur.requestType === "GOODS") {
            const nq = body.newQuotation;
            if (
              nq &&
              (nq.vendorName?.trim() ||
                nq.price ||
                nq.termsAndConditions?.trim() ||
                nq.paymentTerms?.trim() ||
                nq.warranty?.trim() ||
                nq.expectedDeliveryDate?.trim())
            ) {
              const added = normalizeQuotationEntry(nq, "FINANCE");
              if (!added.vendorName || !added.termsAndConditions || added.price <= 0 || !added.expectedDeliveryDate) {
                throw new ValidationError("New quotation requires vendor name, terms, price > 0, and expected delivery date.");
              }
              nextQuotations = [...nextQuotations, added];
              nextSelectedId = added.id;
            } else if (body.selectedQuotationId) {
              const found = nextQuotations.find((q) => q.id === body.selectedQuotationId);
              if (!found) {
                throw new ValidationError("Selected quotation not found on this indent.");
              }
              nextSelectedId = found.id;
            }
          }

          const selected = nextQuotations.find((q) => q.id === nextSelectedId);
          approvedAmount =
            cur.requestType === "GOODS"
              ? selected?.price ?? indentItemsTotal(cur.items)
              : indentItemsTotal(cur.items);
          paymentType = cur.requestType === "GOODS" ? "VENDOR" : "STAFF_REIMBURSEMENT";
          const payeeName = cur.requestType === "GOODS" ? (selected?.vendorName ?? "Vendor") : cur.hodName;

          const paymentRef = db
            .collection("colleges")
            .doc(session.collegeId)
            .collection("financePayments")
            .doc();

          tx.set(paymentRef, {
            collegeId: session.collegeId,
            type: paymentType,
            payeeName,
            amount: approvedAmount,
            purpose: cur.title,
            relatedIndentId: id,
            status: "PENDING",
            createdBy: session.uid,
            createdByName: rawName,
            createdAt: now,
            updatedAt: now,
          });

          const auditRef = db
            .collection("colleges")
            .doc(session.collegeId)
            .collection("financeAuditLogs")
            .doc();

          tx.set(auditRef, {
            collegeId: session.collegeId,
            action: "PAYMENT_CREATED",
            performedBy: session.uid,
            performedByName: rawName,
            targetId: paymentRef.id,
            details: { indentId: id, title: cur.title, amount: approvedAmount, type: paymentType },
            timestamp: now,
          });

          const nextStatus: IndentStatus = "APPROVED";
          const history = [
            ...(cur.history ?? []),
            {
              action: nextStatus,
              byRole: "FINANCE" as const,
              byUid: session.uid,
              byName: rawName,
              at: now,
              remarks:
                cur.requestType === "GOODS"
                  ? `Approved${selected ? ` (${selected.vendorName}, ${formatCurrency(approvedAmount)})` : ` (${formatCurrency(approvedAmount)})`}. Vendor payment queued.`
                  : `Approved (${formatCurrency(approvedAmount)}). Staff reimbursement payment queued.`,
            },
          ];

          tx.update(docRef, {
            status: nextStatus,
            ...(cur.requestType === "GOODS" ? { quotations: nextQuotations, selectedQuotationId: nextSelectedId } : {}),
            financePaymentId: paymentRef.id,
            history,
            updatedAt: now,
          });
        });

        const msg =
          existing.requestType === "GOODS"
            ? `Finance (${rawName}) approved "${existing.title}" (${formatCurrency(approvedAmount)}). Purchase Dept can now buy and upload receipt.`
            : `Finance (${rawName}) approved Non-Goods indent "${existing.title}" (${formatCurrency(approvedAmount)}) for Staff Reimbursement. HOD can mark Satisfied/Not Satisfied once work completes.`;

        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_FINANCE_APPROVED", "Indent Approved by Finance", msg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_FINANCE_APPROVED", "Indent Approved by Finance", msg, `/principal/indents/${id}`),
          ...(existing.requestType === "GOODS"
            ? [notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_FINANCE_APPROVED", "Finance Approved - Ready to Buy", msg, `/purchase/indents/${id}`)]
            : []),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN") {
        if (existing.status !== "PENDING_FINANCE_REVIEW") {
          return NextResponse.json({ error: "Indent is not awaiting Finance review." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when returning an indent." }, { status: 400 });
        }
        const nextStatus: IndentStatus =
          existing.requestType === "GOODS" ? "RETURNED_TO_PURCHASE" : "RETURNED_TO_PRINCIPAL";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "FINANCE" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });

        if (existing.requestType === "GOODS") {
          await notifyRole(
            db,
            session.collegeId,
            "PURCHASE_DEPT",
            "INDENT_RETURNED_FINANCE",
            "Indent Returned by Finance",
            `Finance (${rawName}) returned "${existing.title}" to Purchase Dept: ${remarks}`,
            `/purchase/indents/${id}`
          );
        } else {
          await notifyPrincipalAndVp(
            db,
            session.collegeId,
            "INDENT_RETURNED_FINANCE",
            "Non-Goods Indent Returned by Finance",
            `Finance (${rawName}) returned "${existing.title}" to Principal / VP: ${remarks}`,
            `/principal/indents/${id}`
          );
        }

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "REJECT") {
        if (existing.status !== "PENDING_FINANCE_REVIEW") {
          return NextResponse.json({ error: "Indent is not awaiting Finance review." }, { status: 400 });
        }
        if (!remarks) {
          return NextResponse.json({ error: "Remarks are required when rejecting." }, { status: 400 });
        }
        const nextStatus: IndentStatus = "REJECTED";
        const history = [
          ...(existing.history ?? []),
          { action: nextStatus, byRole: "FINANCE" as const, byUid: session.uid, byName: rawName, at: now, remarks },
        ];
        await docRef.update({ status: nextStatus, history, updatedAt: now });

        const msg = `Finance (${rawName}) rejected "${existing.title}": ${remarks}`;
        await Promise.all([
          notify(db, session.collegeId, existing.hodUid, "INDENT_REJECTED", "Indent Rejected by Finance", msg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_REJECTED", "Indent Rejected by Finance", msg, `/principal/indents/${id}`),
          ...(existing.requestType === "GOODS"
            ? [notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_REJECTED", "Indent Rejected by Finance", msg, `/purchase/indents/${id}`)]
            : []),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "APPROVE_PO") {
        if (existing.status !== "PO_PENDING_FINANCE") {
          return NextResponse.json(
            { error: "Purchase Order is not awaiting Finance acceptance." },
            { status: 400 }
          );
        }

        const nextStatus: IndentStatus = "PO_APPROVED";
        const poLabel = existing.purchaseOrder?.pqNoWithDate ?? "";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "FINANCE" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks: `PO ${poLabel} accepted by Finance${remarks ? ` — ${remarks}` : ""}`,
          },
        ];

        await docRef.update({
          status: nextStatus,
          poApprovedAt: now,
          poApprovedBy: session.uid,
          poApprovedByName: rawName,
          poReturnedReason: "",
          history,
          updatedAt: now,
        });

        const purMsg = `Finance (${rawName}) accepted Purchase Order ${poLabel} for "${existing.title}". Upload the Purchase Receipt next before preparing Gate Pass.`;
        const shareMsg = `Purchase Order ${poLabel} for "${existing.title}" (${existing.department}) was accepted by Finance and shared with your dashboard.`;
        await Promise.all([
          notifyRole(db, session.collegeId, "PURCHASE_DEPT", "INDENT_PO_APPROVED", "PO Accepted - Upload Receipt", purMsg, `/purchase/indents/${id}`),
          notify(db, session.collegeId, existing.hodUid, "INDENT_PO_APPROVED", "Purchase Order Issued", shareMsg, `${raiserBase(existing.department)}/indents/${id}`),
          notifyPrincipalAndVp(db, session.collegeId, "INDENT_PO_APPROVED", "Purchase Order Issued", shareMsg, `/principal/indents/${id}`),
        ]);

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      if (action === "RETURN_PO") {
        if (existing.status !== "PO_PENDING_FINANCE") {
          return NextResponse.json(
            { error: "Purchase Order is not awaiting Finance acceptance." },
            { status: 400 }
          );
        }
        if (!remarks) {
          return NextResponse.json(
            { error: "Enter remarks explaining why the Purchase Order is returned." },
            { status: 400 }
          );
        }

        const nextStatus: IndentStatus = "PO_RETURNED_TO_PURCHASE";
        const history = [
          ...(existing.history ?? []),
          {
            action: nextStatus,
            byRole: "FINANCE" as const,
            byUid: session.uid,
            byName: rawName,
            at: now,
            remarks,
          },
        ];

        await docRef.update({
          status: nextStatus,
          poReturnedReason: remarks,
          history,
          updatedAt: now,
        });

        await notifyRole(
          db,
          session.collegeId,
          "PURCHASE_DEPT",
          "INDENT_PO_RETURNED",
          "Purchase Order Returned by Finance",
          `Finance (${rawName}) returned Purchase Order for "${existing.title}": ${remarks}`,
          `/purchase/indents/${id}`
        );

        const updated = (await docRef.get()).data();
        return NextResponse.json({ request: { id, ...updated } }, { status: 200 });
      }

      return NextResponse.json({ error: "Invalid Finance action" }, { status: 400 });
    }

    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Failed to update indent request" }, { status: 500 });
  }
}
