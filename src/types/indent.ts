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

export const INDENT_CATEGORIES = Array.from(
  new Set<string>([...NON_RECURRING_CATEGORIES, ...RECURRING_CATEGORIES])
);

const NON_RECURRING_SET = new Set<string>(NON_RECURRING_CATEGORIES);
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
  | "PENDING_PURCHASE_REVIEW"        // GOODS: Principal/VP accepted -> Purchase Dept verifies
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
  price: number;
  expectedDeliveryDate: string; // ISO date
  itemPrices?: IndentQuotationItemPrice[];
  addedBy?: "PURCHASE_DEPT" | "FINANCE";
}

// ─── Approval History ───────────────────────────────────────────────────────

export interface IndentApprovalAction {
  action: IndentStatus;
  byRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "PURCHASE_DEPT" | "FINANCE";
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
