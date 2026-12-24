import type { Timestamp } from "firebase/firestore";
import { NON_RECURRING_CATEGORIES, RECURRING_CATEGORIES } from "./budget";

// ─── Indent Request ──────────────────────────────────────────────────────────
// GOODS:     HOD → Principal/VP → Purchase Dept (verify + ≥3 quotations) → Finance
//            → Purchase Dept (Buy & Receipt → Gate Pass)
//            → HOD (Received → Installed → Demo → Satisfied / Not Satisfied → GRN)
//            → Principal/VP (Accept GRN) → Completed (shared with Purchase Dept)
// NON_GOODS: HOD → Principal/VP → Finance (Staff Reimbursement Payment)
//            → HOD (Work Done: Satisfied / Not Satisfied → GRN)
//            → Principal/VP (Accept GRN) → Completed (shared with Finance)

const LEGACY_NON_RECURRING_CATEGORIES = [
  "Lab Equipment",
  "Other Equipment",
  "Furniture",
] as const;

const LEGACY_RECURRING_CATEGORIES = [
  "Workshops/Seminars/Paper Presentations",
  "Guest Faculty/Guest Lectures",
  "Department Forum's Activities",
  "Inhouse R&D Activities",
  "Equipment Maintenance & Consumables",
  "Printing & Stationery",
  "Miscellaneous/Unforeseen Items",
] as const;

export const INDENT_CATEGORIES = Array.from(
  new Set<string>([
    ...NON_RECURRING_CATEGORIES,
    ...RECURRING_CATEGORIES,
    ...LEGACY_NON_RECURRING_CATEGORIES,
    ...LEGACY_RECURRING_CATEGORIES,
  ])
);

const NON_RECURRING_SET = new Set<string>([
  ...NON_RECURRING_CATEGORIES,
  ...LEGACY_NON_RECURRING_CATEGORIES,
]);
export function defaultIndentRequestType(category: string): "GOODS" | "NON_GOODS" {
  return NON_RECURRING_SET.has(category) ? "GOODS" : "NON_GOODS";
}

export type IndentRequestType = "GOODS" | "NON_GOODS";

export const INDENT_REQUEST_TYPE_LABELS: Record<IndentRequestType, string> = {
  GOODS: "Goods",
  NON_GOODS: "Non-Goods",
};

export type IndentStatus =
  | "PENDING_PRINCIPAL_VERIFICATION" // HOD raised/resubmitted; awaiting Principal / VP
  | "PRINCIPAL_REJECTED"             // terminal: cancelled by Principal / VP
  | "RETURNED_TO_HOD"                // Principal / VP returned to HOD to edit & resubmit
  | "PENDING_MANAGEMENT_APPROVAL"    // Emergency indent: Principal/VP accepted -> awaiting Management
  | "MANAGEMENT_REJECTED"            // terminal: Emergency indent cancelled by Management
  | "PENDING_PURCHASE_REVIEW"        // GOODS: Principal/VP (or Management for Emergency) accepted -> Purchase Dept verifies
  | "PURCHASE_ACCEPTED"              // GOODS: Purchase Dept accepted; gathering 3+ quotations
  | "REJECTED_BY_PURCHASE"           // terminal (GOODS): rejected by Purchase Dept
  | "RETURNED_TO_PRINCIPAL"          // Purchase Dept or Finance returned to Principal/VP with reason
  | "PENDING_FINANCE_REVIEW"         // GOODS: Purchase sent quotations; NON_GOODS: Principal accepted -> Finance
  | "RETURNED_TO_PURCHASE"           // GOODS: Finance returned to Purchase Dept with reason
  | "REJECTED"                       // terminal: rejected by Finance
  | "APPROVED"                       // Finance approved & created payment (GOODS: prepare PO; NON_GOODS: work done check)
  | "PO_PENDING_FINANCE"             // GOODS: Purchase prepared PO -> Finance reviews PO (Accept / Return)
  | "PO_RETURNED_TO_PURCHASE"        // GOODS: Finance returned PO with reason -> Purchase fixes & resends
  | "PO_APPROVED"                    // GOODS: Finance accepted PO -> shared with HOD/Principal & Gate Pass opens
  | "GOODS_PURCHASED"                // GOODS (legacy/optional receipt step): Purchase prepares Gate Pass
  | "GATE_PASS_ISSUED"               // GOODS: Purchase prepared Gate Pass; dispatched to college department
  | "GOODS_RECEIVED"                 // GOODS: HOD clicked "Received"
  | "GOODS_INSTALLED"                // GOODS: HOD clicked "Installed"
  | "DEMO_COMPLETED"                 // GOODS: HOD clicked "Demonstration Done"
  | "NOT_SATISFIED"                  // GOODS/NON_GOODS: HOD marked "Not Satisfied" with reason (pending; no GRN yet)
  | "AWAITING_GRN"                   // GOODS/NON_GOODS: HOD clicked "Satisfied"; preparing & uploading GRN
  | "GRN_PENDING_PRINCIPAL"          // GOODS/NON_GOODS: HOD prepared GRN -> awaiting Principal / VP acceptance
  | "COMPLETED";                     // terminal: Principal/VP accepted GRN -> shared with Purchase Dept / Finance

export const INDENT_STATUS_LABELS: Record<IndentStatus, string> = {
  PENDING_PRINCIPAL_VERIFICATION: "Pending Principal Verification",
  PRINCIPAL_REJECTED: "Rejected by Principal",
  RETURNED_TO_HOD: "Returned to HOD",
  PENDING_MANAGEMENT_APPROVAL: "Pending Management Approval",
  MANAGEMENT_REJECTED: "Rejected by Management",
  PENDING_PURCHASE_REVIEW: "Pending Purchase Verification",
  PURCHASE_ACCEPTED: "Accepted by Purchase Dept",
  REJECTED_BY_PURCHASE: "Rejected by Purchase Dept",
  RETURNED_TO_PRINCIPAL: "Returned to Principal / VP",
  PENDING_FINANCE_REVIEW: "Pending Finance Review",
  RETURNED_TO_PURCHASE: "Returned to Purchase Dept",
  REJECTED: "Rejected by Finance",
  APPROVED: "Finance Approved",
  PO_PENDING_FINANCE: "PO Pending Finance Acceptance",
  PO_RETURNED_TO_PURCHASE: "PO Returned to Purchase Dept",
  PO_APPROVED: "PO Approved - Upload Receipt",
  GOODS_PURCHASED: "Receipt Uploaded - Prepare Gate Pass",
  GATE_PASS_ISSUED: "Dispatched with Gate Pass",
  GOODS_RECEIVED: "Goods Received by HOD",
  GOODS_INSTALLED: "Goods Installed",
  DEMO_COMPLETED: "Demonstration Completed",
  NOT_SATISFIED: "Not Satisfied (Pending)",
  AWAITING_GRN: "Satisfied - Prepare GRN",
  GRN_PENDING_PRINCIPAL: "GRN Pending Principal Acceptance",
  COMPLETED: "Completed",
};

// ─── Line Items ─────────────────────────────────────────────────────────────

export interface IndentItem {
  id: string;
  description: string;
  quantity: number;
  estimatedUnitPrice: number;
  // Link back to the Finance-approved department BudgetRequest item so indents
  // strictly pull from approved budget lines and cap cumulative quantity.
  budgetRequestId?: string;
  budgetCategory?: string;
  budgetItemId?: string;
}

export function indentItemTotal(item: IndentItem): number {
  return (item.quantity || 0) * (item.estimatedUnitPrice || 0);
}

export function indentItemsTotal(items: IndentItem[] | undefined): number {
  return (items ?? []).reduce((sum, item) => sum + indentItemTotal(item), 0);
}

// ─── Quotations ─────────────────────────────────────────────────────────────

export interface IndentQuotationItemPrice {
  itemId: string;
  description: string;
  quantity: number;
  unitRate: number;
  total: number;
}

export interface IndentQuotation {
  id: string;
  vendorName: string;
  vendorAddress?: string;
  quotationNumber?: string;
  termsAndConditions: string;
  // Detailed pricing & taxes (auto-fills Purchase Order & GRN)
  basicPrice?: number;
  discount?: number;
  sgstPercent?: number;
  cgstPercent?: number;
  igstPercent?: number;
  freight?: number;
  otherCharges?: number;
  price: number; // Net Worth / Total Quoted Amount (INR)
  expectedDeliveryDate: string; // ISO date
  // Detailed terms (auto-fills Purchase Order Terms & Conditions)
  paymentTerms?: string;
  warranty?: string;
  taxes?: string;
  transport?: string;
  otherTerms?: string;
  itemPrices?: IndentQuotationItemPrice[];
  addedBy?: "PURCHASE_DEPT" | "FINANCE";
}

export function computeQuotationTotals(q: {
  itemPrices?: IndentQuotationItemPrice[];
  basicPrice?: number;
  discount?: number;
  sgstPercent?: number;
  cgstPercent?: number;
  igstPercent?: number;
  freight?: number;
  otherCharges?: number;
  price?: number;
}) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const hasRatedItems = (q.itemPrices ?? []).some((it) => (Number(it.unitRate) || 0) > 0);
  const itemSum = hasRatedItems
    ? round2((q.itemPrices ?? []).reduce((s, it) => s + (Number(it.total) || 0), 0))
    : 0;
  const discount = Math.max(0, round2(Number(q.discount) || 0));
  const sgstPercent = Math.max(0, round2(Number(q.sgstPercent) || 0));
  const cgstPercent = Math.max(0, round2(Number(q.cgstPercent) || 0));
  const igstPercent = Math.max(0, round2(Number(q.igstPercent) || 0));
  const freight = Math.max(0, round2(Number(q.freight) || 0));
  const otherCharges = Math.max(0, round2(Number(q.otherCharges) || 0));

  let basicPrice = itemSum > 0 ? itemSum : Math.max(0, round2(Number(q.basicPrice) || 0));
  if (
    basicPrice === 0 &&
    (Number(q.price) || 0) > 0 &&
    discount === 0 &&
    sgstPercent === 0 &&
    cgstPercent === 0 &&
    igstPercent === 0 &&
    freight === 0 &&
    otherCharges === 0
  ) {
    basicPrice = round2(Number(q.price) || 0);
  }

  const taxable = Math.max(0, round2(basicPrice - discount));
  const sgstAmount = round2((taxable * sgstPercent) / 100);
  const cgstAmount = round2((taxable * cgstPercent) / 100);
  const igstAmount = round2((taxable * igstPercent) / 100);
  const netWorth = round2(taxable + sgstAmount + cgstAmount + igstAmount + freight + otherCharges);
  const total =
    basicPrice > 0 || discount > 0 || sgstPercent > 0 || cgstPercent > 0 || igstPercent > 0 || freight > 0 || otherCharges > 0
      ? netWorth
      : Math.max(0, round2(Number(q.price) || 0));

  return {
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
    total,
  };
}

export function formatQuotationTaxesText(q: {
  sgstPercent?: number;
  cgstPercent?: number;
  igstPercent?: number;
  sgstAmount?: number;
  cgstAmount?: number;
  igstAmount?: number;
}): string {
  const sgst = Number(q.sgstPercent) || 0;
  const cgst = Number(q.cgstPercent) || 0;
  const igst = Number(q.igstPercent) || 0;
  const taxRupees =
    Math.round(
      ((Number(q.sgstAmount) || 0) + (Number(q.cgstAmount) || 0) + (Number(q.igstAmount) || 0)) * 100
    ) / 100;
  const amountLabel = `₹${taxRupees.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const parts: string[] = [];
  if (sgst > 0) parts.push(`SGST ${sgst}%`);
  if (cgst > 0) parts.push(`CGST ${cgst}%`);
  if (igst > 0) parts.push(`IGST ${igst}%`);
  if (parts.length === 0) return taxRupees > 0 ? amountLabel : "₹0";
  return taxRupees > 0 ? `${amountLabel} (${parts.join(" + ")})` : parts.join(" + ");
}

export function buildQuotationTermsSummary(q: {
  termsAndConditions?: string;
  paymentTerms?: string;
  warranty?: string;
  taxes?: string;
  transport?: string;
  otherTerms?: string;
}): string {
  const direct = String(q.termsAndConditions ?? "").trim();
  if (direct) return direct;
  const parts: string[] = [];
  if (q.paymentTerms?.trim()) parts.push(`Payment: ${q.paymentTerms.trim()}`);
  if (q.warranty?.trim()) parts.push(`Warranty: ${q.warranty.trim()}`);
  if (q.taxes?.trim()) parts.push(`Taxes: ${q.taxes.trim()}`);
  if (q.transport?.trim()) parts.push(`Transport: ${q.transport.trim()}`);
  if (q.otherTerms?.trim()) parts.push(q.otherTerms.trim());
  return parts.join(" | ");
}

// ─── Approval History ───────────────────────────────────────────────────────

export interface IndentApprovalAction {
  action: IndentStatus;
  byRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "MANAGEMENT" | "PURCHASE_DEPT" | "FINANCE";
  byUid: string;
  byName: string;
  at: Timestamp;
  remarks?: string;
}

export interface IndentPurchaseOrderItem {
  id: string;
  sNo: number;
  description: string;
  itemSpecification: string;
  uom: string;
  qty: number;
  rate: number;
  value: number;
  discountPercent: number;
  sgst: number;
  cgst: number;
}

export interface IndentPurchaseOrderTerms {
  usageAt: string;
  paymentTerms: string;
  deliveryPeriod: string;
  warranty: string;
  taxes: string;
  transport: string;
  otherTerms: string;
}

export interface IndentPurchaseOrder {
  address: string;
  supplierAddress: string;
  reqNoWithDate: string;
  enqWithDate: string;
  qutNoWithDate: string;
  pqNoWithDate: string;
  consigneeAddress: string;
  phNo?: string;
  contactNo?: string;
  phNoAndContactNo: string;
  items: IndentPurchaseOrderItem[];
  rupeesInWords: string;
  basicPrice: number;
  discount: number;
  sgstPercent: number;
  cgstPercent: number;
  igstPercent: number;
  sgstAmount: number;
  cgstAmount: number;
  igstAmount: number;
  freight: number;
  otherCharges: number;
  netWorth: number;
  selectedQuotation?: IndentQuotation;
  termsAndConditions: IndentPurchaseOrderTerms;
}

export interface IndentGrnItem {
  id: string;
  sNo: number;
  itemCode: string;
  itemName: string;
  itemSpecification: string;
  uom: string;
  dcQty: number;
  receivedQty: number;
  acceptedQty: number;
  unitPrice: number;
  value: number;
}

export interface IndentGrnDetails {
  lrNo: string;
  gpNo: string;
  gpDt: string;
  invoiceNo: string;
  invoiceDt: string;
  supplierAddress: string;
  grnNo: string;
  date: string;
  reqNoAndDt: string;
  poNoAndDt: string;
  items: IndentGrnItem[];
  narration: string;
  gross: number;
  discount: number;
  sgst: number;
  cgst: number;
  igst: number;
  otherCharges: number;
  freight: number;
  roundoff: number;
  grandTotal: number;
}

// ─── Indent Request ─────────────────────────────────────────────────────────

export interface IndentRequest {
  id: string;
  collegeId: string;
  hodUid: string;
  hodName: string;
  department: string;
  title: string;
  category: string;
  requestType: IndentRequestType;
  items: IndentItem[];
  status: IndentStatus;
  // Emergency Budget Indent (bypasses approved-budget item restrictions, requires Management approval)
  isEmergency?: boolean;
  emergencyReason?: string;
  managementApprovedBy?: string;
  managementApprovedByName?: string;
  managementApprovedAt?: Timestamp;
  quotations: IndentQuotation[]; // Purchase Department fills in, min 3 before forwarding to Finance
  selectedQuotationId?: string;  // Purchase Department's recommended vendor
  history: IndentApprovalAction[];
  financePaymentId?: string;     // set once Finance approves
  receiptUrl?: string;           // set once Purchase Department buys the goods and uploads a bill
  receiptFileName?: string;
  receiptAmount?: number;        // actual amount paid, may differ slightly from the quoted price
  receiptUploadedBy?: string;
  receiptUploadedByName?: string;
  receiptUploadedAt?: Timestamp;
  // Gate Pass (GOODS only - prepared by Purchase Department after receipt upload)
  gatePassNumber?: string; // Sl. No.
  gatePassDispatchDate?: string; // ISO date
  gatePassSupplierName?: string;
  gatePassMaterialName?: string;
  gatePassQuantity?: string;
  gatePassVehicleNumber?: string;
  gatePassUnloadingPoint?: string;
  gatePassInTime?: string;
  gatePassOutTime?: string;
  gatePassRemarks?: string; // Other information if any
  gatePassUrl?: string;
  gatePassFileName?: string;
  gatePassIssuedBy?: string;
  gatePassIssuedByName?: string;
  gatePassIssuedAt?: Timestamp;
  // Purchase Order (GOODS only - prepared by Purchase Department after Finance approves quotations, then accepted by Finance)
  purchaseOrder?: IndentPurchaseOrder;
  poSubmittedAt?: Timestamp;
  poSubmittedBy?: string;
  poSubmittedByName?: string;
  poApprovedAt?: Timestamp;
  poApprovedBy?: string;
  poApprovedByName?: string;
  poReturnedReason?: string;
  // Post-delivery sequential checkpoints (GOODS only - clicked by HOD)
  receivedAt?: Timestamp;
  receivedBy?: string;
  receivedByName?: string;
  installedAt?: Timestamp;
  installedBy?: string;
  installedByName?: string;
  demonstratedAt?: Timestamp;
  demonstratedBy?: string;
  demonstratedByName?: string;
  // Satisfaction checkpoint (both GOODS after Demo, and NON_GOODS after Finance payment)
  satisfactionStatus?: "SATISFIED" | "NOT_SATISFIED";
  satisfiedAt?: Timestamp;
  satisfiedBy?: string;
  satisfiedByName?: string;
  notSatisfiedReason?: string;
  notSatisfiedAt?: Timestamp;
  notSatisfiedBy?: string;
  notSatisfiedByName?: string;
  // GRN (Goods Receipt Note) - prepared by HOD after Satisfied, then accepted by Principal/VP
  grnUrl?: string;
  grnFileName?: string;
  grnNumber?: string;
  grnMessage?: string;
  grnDetails?: IndentGrnDetails;
  grnUploadedBy?: string;
  grnUploadedByName?: string;
  grnUploadedAt?: Timestamp;
  grnAcceptedBy?: string;
  grnAcceptedByName?: string;
  grnAcceptedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
