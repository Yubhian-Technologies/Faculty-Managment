"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  ExternalLink,
  PauseCircle,
  Pencil,
  Truck,
  X,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  INDENT_STATUS_LABELS,
  type IndentApprovalAction,
  type IndentRequest,
  type IndentStatus,
} from "@/types";

import { IndentStatusBadge } from "./IndentStatusBadge";
import { isEmergencyIndentRequest } from "./EmergencyIndentBanner";

type StepState = "done" | "active" | "hold" | "rejected" | "upcoming" | "stopped";

interface TimelineStep {
  id: string;
  title: string;
  state: StepState;
  subtitle?: string;
  actor?: string;
  timestamp?: string;
  reason?: string;
  details?: Array<{ label: string; value: string }>;
  subCheckpoints?: Array<{ label: string; done: boolean; detail?: string }>;
  links?: Array<{ label: string; url: string }>;
  actionLabel?: string;
  onAction?: () => void;
}

interface IndentOrderTimelineProps {
  request: IndentRequest;
  viewerRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL";
  onHodEditResubmit?: () => void;
}

function latestEntry(
  history: IndentApprovalAction[] | undefined,
  ...actions: IndentStatus[]
): IndentApprovalAction | undefined {
  const set = new Set<IndentStatus>(actions);
  return [...(history ?? [])].reverse().find((h) => set.has(h.action));
}

const REJECTED_STATUSES = new Set<IndentStatus>([
  "PRINCIPAL_REJECTED",
  "MANAGEMENT_REJECTED",
  "REJECTED_BY_PURCHASE",
  "REJECTED",
]);

const HOLD_STATUSES = new Set<IndentStatus>([
  "RETURNED_TO_HOD",
  "RETURNED_TO_PRINCIPAL",
  "RETURNED_TO_PURCHASE",
  "PO_RETURNED_TO_PURCHASE",
  "NOT_SATISFIED",
]);

function buildSteps(
  request: IndentRequest,
  viewerRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL",
  onHodEditResubmit?: () => void
): TimelineStep[] {
  const isGoods = request.requestType !== "NON_GOODS";
  const history = request.history ?? [];
  const s = request.status;
  const isRejected = REJECTED_STATUSES.has(s);

  const firstRaised = history.find((h) => h.action === "PENDING_PRINCIPAL_VERIFICATION");
  const allSubmissions = history.filter((h) => h.action === "PENDING_PRINCIPAL_VERIFICATION");
  const latestSubmission = allSubmissions[allSubmissions.length - 1];
  const wasResubmittedByHod = allSubmissions.length > 1;

  // Reached flags derived robustly from status + timestamps + history
  const isEmergency = isEmergencyIndentRequest(request);
  const passedPrincipal =
    s !== "PENDING_PRINCIPAL_VERIFICATION" &&
    s !== "RETURNED_TO_HOD" &&
    s !== "PRINCIPAL_REJECTED";

  const passedManagement =
    !isEmergency ||
    (passedPrincipal &&
      s !== "PENDING_MANAGEMENT_APPROVAL" &&
      s !== "MANAGEMENT_REJECTED" &&
      !(
        s === "RETURNED_TO_PRINCIPAL" &&
        !(history ?? []).some(
          (h) => h.action === "PENDING_PURCHASE_REVIEW" || h.action === "PENDING_FINANCE_REVIEW"
        )
      ));

  const passedPurchase =
    isGoods &&
    [
      "PENDING_FINANCE_REVIEW",
      "RETURNED_TO_PURCHASE",
      "REJECTED",
      "APPROVED",
      "GOODS_PURCHASED",
      "GATE_PASS_ISSUED",
      "GOODS_RECEIVED",
      "GOODS_INSTALLED",
      "DEMO_COMPLETED",
      "NOT_SATISFIED",
      "AWAITING_GRN",
      "GRN_PENDING_PRINCIPAL",
      "COMPLETED",
    ].includes(s);

  const financeApproved = [
    "APPROVED",
    "PO_PENDING_FINANCE",
    "PO_RETURNED_TO_PURCHASE",
    "PO_APPROVED",
    "GOODS_PURCHASED",
    "GATE_PASS_ISSUED",
    "GOODS_RECEIVED",
    "GOODS_INSTALLED",
    "DEMO_COMPLETED",
    "NOT_SATISFIED",
    "AWAITING_GRN",
    "GRN_PENDING_PRINCIPAL",
    "COMPLETED",
  ].includes(s);

  const dispatchedWithGatePass = [
    "GATE_PASS_ISSUED",
    "GOODS_RECEIVED",
    "GOODS_INSTALLED",
    "DEMO_COMPLETED",
    "NOT_SATISFIED",
    "AWAITING_GRN",
    "GRN_PENDING_PRINCIPAL",
    "COMPLETED",
  ].includes(s);

  const satisfactionDone = ["AWAITING_GRN", "GRN_PENDING_PRINCIPAL", "COMPLETED"].includes(s);

  // Build steps
  const steps: TimelineStep[] = [];

  // 1. Indent Raised
  steps.push({
    id: "raised",
    title: wasResubmittedByHod ? "Indent Raised & Resubmitted" : "Indent Raised",
    state: "done",
    subtitle: wasResubmittedByHod
      ? `Originally raised by ${request.hodName}; revised and restarted verification.`
      : `${request.department} · ${request.category}`,
    actor: request.hodName,
    timestamp: formatDateTime((latestSubmission?.at ?? firstRaised?.at ?? request.createdAt) as Parameters<typeof formatDateTime>[0]),
  });

  // 2. Principal / VP Verification
  const prinAction = latestEntry(
    history,
    ...(isEmergency ? (["PENDING_MANAGEMENT_APPROVAL"] as IndentStatus[]) : ([] as IndentStatus[])),
    "PENDING_PURCHASE_REVIEW",
    ...(isGoods ? ([] as IndentStatus[]) : (["PENDING_FINANCE_REVIEW"] as IndentStatus[]))
  );
  const prinReject = latestEntry(history, "PRINCIPAL_REJECTED");
  const prinReturn = latestEntry(history, "RETURNED_TO_HOD");

  let prinState: StepState = "upcoming";
  let prinSubtitle = "";
  let prinReason: string | undefined;
  let prinActor: string | undefined;
  let prinTime: string | undefined;
  let prinEditAction: (() => void) | undefined;

  if (s === "PENDING_PRINCIPAL_VERIFICATION") {
    prinState = "active";
    prinSubtitle = wasResubmittedByHod
      ? "Resubmitted after changes — waiting for Principal / VP verification."
      : "Waiting for Principal / Vice Principal verification.";
  } else if (s === "RETURNED_TO_HOD") {
    prinState = "hold";
    prinSubtitle = "On Hold — Returned to HOD for edits. After editing & sharing, tracking restarts from Principal verification.";
    prinReason = prinReturn?.remarks;
    prinActor = prinReturn?.byName;
    prinTime = prinReturn?.at ? formatDateTime(prinReturn.at) : undefined;
    if (viewerRole === "HOD" && onHodEditResubmit) {
      prinEditAction = onHodEditResubmit;
    }
  } else if (s === "PRINCIPAL_REJECTED") {
    prinState = "rejected";
    prinSubtitle = "Timeline Stopped — Indent cancelled by Principal / Vice Principal.";
    prinReason = prinReject?.remarks;
    prinActor = prinReject?.byName;
    prinTime = prinReject?.at ? formatDateTime(prinReject.at) : undefined;
  } else if (passedPrincipal) {
    prinState = "done";
    prinSubtitle = isEmergency
      ? "Accepted & submitted to Management for emergency approval."
      : isGoods
        ? "Accepted & forwarded to Purchase Department."
        : "Accepted & forwarded directly to Finance.";
    prinActor = prinAction?.byName;
    prinTime = prinAction?.at ? formatDateTime(prinAction.at) : undefined;
  }

  steps.push({
    id: "principal",
    title: "Principal / VP Verification",
    state: prinState,
    subtitle: prinSubtitle,
    reason: prinReason,
    actor: prinActor,
    timestamp: prinTime,
    actionLabel: prinEditAction ? "Edit & Resubmit Indent" : undefined,
    onAction: prinEditAction,
  });

  // 2b. Management Approval (Emergency Indents only)
  if (isEmergency) {
    const mgmtApprove = latestEntry(history, "PENDING_PURCHASE_REVIEW", "PENDING_FINANCE_REVIEW");
    const mgmtReject = latestEntry(history, "MANAGEMENT_REJECTED");
    const mgmtReturn = latestEntry(history, "RETURNED_TO_PRINCIPAL");

    let mgmtState: StepState = s === "PRINCIPAL_REJECTED" ? "stopped" : "upcoming";
    let mgmtSubtitle =
      mgmtState === "stopped"
        ? "Stopped due to Principal rejection."
        : "Awaiting Principal / VP acceptance.";
    let mgmtReason: string | undefined;
    let mgmtActor: string | undefined;
    let mgmtTime: string | undefined;

    if (s === "PENDING_MANAGEMENT_APPROVAL") {
      mgmtState = "active";
      mgmtSubtitle = "Waiting for Management emergency approval.";
    } else if (s === "RETURNED_TO_PRINCIPAL" && mgmtReturn?.byRole === "MANAGEMENT") {
      mgmtState = "hold";
      mgmtSubtitle = "On Hold — Returned to Principal / VP by Management.";
      mgmtReason = mgmtReturn.remarks;
      mgmtActor = mgmtReturn.byName;
      mgmtTime = mgmtReturn.at ? formatDateTime(mgmtReturn.at) : undefined;
    } else if (s === "MANAGEMENT_REJECTED") {
      mgmtState = "rejected";
      mgmtSubtitle = "Timeline Stopped — Rejected by Management.";
      mgmtReason = mgmtReject?.remarks;
      mgmtActor = mgmtReject?.byName;
      mgmtTime = mgmtReject?.at ? formatDateTime(mgmtReject.at) : undefined;
    } else if (passedManagement) {
      mgmtState = "done";
      mgmtSubtitle = isGoods
        ? "Approved by Management & forwarded to Purchase Department."
        : "Approved by Management & forwarded directly to Finance.";
      mgmtActor = request.managementApprovedByName ?? mgmtApprove?.byName;
      mgmtTime = request.managementApprovedAt
        ? formatDateTime(request.managementApprovedAt)
        : mgmtApprove?.at
          ? formatDateTime(mgmtApprove.at)
          : undefined;
    }

    steps.push({
      id: "management",
      title: "Management Emergency Approval",
      state: mgmtState,
      subtitle: mgmtSubtitle,
      reason: mgmtReason,
      actor: mgmtActor,
      timestamp: mgmtTime,
    });
  }

  // 3. Purchase Department (GOODS only)
  if (isGoods) {
    const purAccept = latestEntry(history, "PURCHASE_ACCEPTED", "PENDING_FINANCE_REVIEW");
    const purReject = latestEntry(history, "REJECTED_BY_PURCHASE");
    const returnedToPrin = latestEntry(history, "RETURNED_TO_PRINCIPAL");
    const selectedQuote = (request.quotations ?? []).find((q) => q.id === request.selectedQuotationId);

    let purState: StepState = isRejected ? "stopped" : "upcoming";
    let purSubtitle = isRejected
      ? "Stopped because indent was rejected earlier."
      : isEmergency
        ? "Awaiting Management emergency approval."
        : "Awaiting Principal acceptance.";
    let purReason: string | undefined;
    let purActor: string | undefined;
    let purTime: string | undefined;

    if (s === "PENDING_PURCHASE_REVIEW") {
      purState = "active";
      purSubtitle = "Waiting for Purchase Department verification.";
    } else if (s === "PURCHASE_ACCEPTED") {
      purState = "active";
      purSubtitle = "Verified by Purchase Dept — gathering 3+ vendor quotations.";
      purActor = purAccept?.byName;
      purTime = purAccept?.at ? formatDateTime(purAccept.at) : undefined;
    } else if (s === "RETURNED_TO_PRINCIPAL" && returnedToPrin?.byRole === "PURCHASE_DEPT") {
      purState = "hold";
      purSubtitle = "On Hold — Returned to Principal / VP by Purchase Dept for correction.";
      purReason = returnedToPrin?.remarks;
      purActor = returnedToPrin?.byName;
      purTime = returnedToPrin?.at ? formatDateTime(returnedToPrin.at) : undefined;
    } else if (s === "REJECTED_BY_PURCHASE") {
      purState = "rejected";
      purSubtitle = "Timeline Stopped — Rejected by Purchase Department.";
      purReason = purReject?.remarks;
      purActor = purReject?.byName;
      purTime = purReject?.at ? formatDateTime(purReject.at) : undefined;
    } else if (passedPurchase) {
      purState = "done";
      purSubtitle = selectedQuote
        ? `${request.quotations.length} quotations sent to Finance · Recommended: ${selectedQuote.vendorName} (${formatCurrency(selectedQuote.price)})`
        : "Quotations verified and forwarded to Finance.";
      purActor = purAccept?.byName;
      purTime = purAccept?.at ? formatDateTime(purAccept.at) : undefined;
    }

    steps.push({
      id: "purchase",
      title: "Purchase Dept Verification & Quotations",
      state: purState,
      subtitle: purSubtitle,
      reason: purReason,
      actor: purActor,
      timestamp: purTime,
    });
  }

  // 4. Finance Approval
  const finApprove = latestEntry(history, "APPROVED");
  const finReject = latestEntry(history, "REJECTED");
  const finReturn = latestEntry(history, "RETURNED_TO_PURCHASE", "RETURNED_TO_PRINCIPAL");

  let finState: StepState =
    s === "PRINCIPAL_REJECTED" || s === "MANAGEMENT_REJECTED" || s === "REJECTED_BY_PURCHASE" ? "stopped" : "upcoming";
  let finSubtitle =
    finState === "stopped"
      ? "Stopped due to prior rejection."
      : isGoods
        ? "Waiting for Purchase quotations."
        : isEmergency && !passedManagement
          ? "Waiting for Management emergency approval."
          : "Waiting for Principal / VP verification.";
  let finReason: string | undefined;
  let finActor: string | undefined;
  let finTime: string | undefined;

  if (s === "PENDING_FINANCE_REVIEW") {
    finState = "active";
    finSubtitle = isGoods
      ? "Waiting for Finance approval & vendor payment sanction."
      : "Waiting for Finance approval & staff reimbursement clearance.";
  } else if (s === "RETURNED_TO_PURCHASE") {
    finState = "hold";
    finSubtitle = "On Hold — Returned to Purchase Department by Finance.";
    finReason = finReturn?.remarks;
    finActor = finReturn?.byName;
    finTime = finReturn?.at ? formatDateTime(finReturn.at) : undefined;
  } else if (!isGoods && s === "RETURNED_TO_PRINCIPAL") {
    finState = "hold";
    finSubtitle = "On Hold — Returned to Principal / VP by Finance.";
    finReason = finReturn?.remarks;
    finActor = finReturn?.byName;
    finTime = finReturn?.at ? formatDateTime(finReturn.at) : undefined;
  } else if (s === "REJECTED") {
    finState = "rejected";
    finSubtitle = "Timeline Stopped — Rejected by Finance.";
    finReason = finReject?.remarks;
    finActor = finReject?.byName;
    finTime = finReject?.at ? formatDateTime(finReject.at) : undefined;
  } else if (financeApproved) {
    finState = "done";
    finSubtitle = isGoods
      ? "Finance approved & vendor payment logged."
      : "Finance approved & staff reimbursement payment queued.";
    finActor = finApprove?.byName;
    finTime = finApprove?.at ? formatDateTime(finApprove.at) : undefined;
  }

  steps.push({
    id: "finance",
    title: "Finance Approval",
    state: finState,
    subtitle: finSubtitle,
    reason: finReason,
    actor: finActor,
    timestamp: finTime,
  });

  // 5. Purchase Order & Gate Pass Dispatch (GOODS only)
  if (isGoods) {
    const links: Array<{ label: string; url: string }> = [];
    if (request.receiptUrl) links.push({ label: request.receiptFileName ?? "View Purchase Bill", url: request.receiptUrl });
    if (request.gatePassUrl) links.push({ label: request.gatePassFileName ?? "View Gate Pass", url: request.gatePassUrl });
    const poReturnedEntry = latestEntry(history, "PO_RETURNED_TO_PURCHASE");

    let gpState: StepState = isRejected ? "stopped" : "upcoming";
    let gpSubtitle = isRejected ? "Stopped." : "Pending Finance approval.";
    let gpReason: string | undefined;
    let gpActor: string | undefined;
    let gpTime: string | undefined;
    let gpDetails: Array<{ label: string; value: string }> | undefined;

    if (s === "APPROVED" || (s === "GOODS_PURCHASED" && !request.poApprovedAt)) {
      gpState = "active";
      gpSubtitle = "Quotations approved — Purchase Dept is preparing the Purchase Order (PO).";
    } else if (s === "PO_PENDING_FINANCE") {
      gpState = "active";
      gpSubtitle = `Purchase Order ${request.purchaseOrder?.pqNoWithDate ?? ""} submitted — waiting for Finance PO acceptance.`;
      gpActor = request.poSubmittedByName;
      gpTime = request.poSubmittedAt ? formatDateTime(request.poSubmittedAt) : undefined;
    } else if (s === "PO_RETURNED_TO_PURCHASE") {
      gpState = "hold";
      gpSubtitle = "On Hold — Purchase Order returned by Finance to Purchase Dept for correction.";
      gpReason = request.poReturnedReason || poReturnedEntry?.remarks;
      gpActor = poReturnedEntry?.byName;
      gpTime = poReturnedEntry?.at ? formatDateTime(poReturnedEntry.at) : undefined;
    } else if (s === "PO_APPROVED") {
      gpState = "active";
      gpSubtitle = "Purchase Order accepted by Finance — Purchase Dept buying goods & uploading Purchase Receipt.";
      gpActor = request.poApprovedByName;
      gpTime = request.poApprovedAt ? formatDateTime(request.poApprovedAt) : undefined;
      if (request.purchaseOrder) {
        gpDetails = [
          ...(request.purchaseOrder.pqNoWithDate ? [{ label: "PO / PQ No.", value: request.purchaseOrder.pqNoWithDate }] : []),
          { label: "PO Net Worth", value: formatCurrency(request.purchaseOrder.netWorth) },
        ];
      }
    } else if (s === "GOODS_PURCHASED" && !!request.poApprovedAt) {
      gpState = "active";
      gpSubtitle = "Purchase Receipt uploaded & shared — Purchase Dept preparing Gate Pass for dispatch.";
      gpActor = request.receiptUploadedByName ?? request.poApprovedByName;
      gpTime = request.receiptUploadedAt
        ? formatDateTime(request.receiptUploadedAt)
        : request.poApprovedAt
          ? formatDateTime(request.poApprovedAt)
          : undefined;
      if (request.purchaseOrder) {
        gpDetails = [
          ...(request.purchaseOrder.pqNoWithDate ? [{ label: "PO / PQ No.", value: request.purchaseOrder.pqNoWithDate }] : []),
          { label: "PO Net Worth", value: formatCurrency(request.purchaseOrder.netWorth) },
        ];
      }
    } else if (dispatchedWithGatePass) {
      gpState = "done";
      gpSubtitle = request.purchaseOrder
        ? "Purchase Order & Gate Pass issued for dispatch."
        : "Goods purchased & Gate Pass issued for dispatch.";
      gpDetails = [
        ...(request.purchaseOrder?.pqNoWithDate
          ? [{ label: "PO / PQ No.", value: request.purchaseOrder.pqNoWithDate }]
          : []),
        ...(request.purchaseOrder
          ? [{ label: "PO Net Worth", value: formatCurrency(request.purchaseOrder.netWorth) }]
          : []),
        ...(request.gatePassNumber ? [{ label: "Sl. No.", value: request.gatePassNumber }] : []),
        ...(request.gatePassDispatchDate ? [{ label: "Date", value: request.gatePassDispatchDate }] : []),
        ...(request.gatePassSupplierName ? [{ label: "Supplier", value: request.gatePassSupplierName }] : []),
        ...(request.gatePassMaterialName ? [{ label: "Material", value: request.gatePassMaterialName }] : []),
        ...(request.gatePassQuantity ? [{ label: "Quantity", value: request.gatePassQuantity }] : []),
        ...(request.gatePassVehicleNumber ? [{ label: "Vehicle No.", value: request.gatePassVehicleNumber }] : []),
        ...(request.gatePassUnloadingPoint ? [{ label: "Unloading Point", value: request.gatePassUnloadingPoint }] : []),
        ...(request.gatePassInTime ? [{ label: "In Time", value: request.gatePassInTime }] : []),
        ...(request.gatePassOutTime ? [{ label: "Out Time", value: request.gatePassOutTime }] : []),
        ...(request.gatePassRemarks ? [{ label: "Other Info", value: request.gatePassRemarks }] : []),
      ];
      gpActor = request.gatePassIssuedByName ?? request.receiptUploadedByName;
      gpTime = request.gatePassIssuedAt ? formatDateTime(request.gatePassIssuedAt) : undefined;
    }

    steps.push({
      id: "dispatch",
      title: "Purchase Order & Dispatch (Gate Pass)",
      state: gpState,
      subtitle: gpSubtitle,
      reason: gpReason,
      actor: gpActor,
      timestamp: gpTime,
      details: gpDetails && gpDetails.length > 0 ? gpDetails : undefined,
      links: links.length > 0 ? links : undefined,
    });
  }

  // 6. Delivery / Work Verification & Satisfaction
  if (isGoods) {
    const subCheckpoints = [
      {
        label: "Received",
        done: !!request.receivedAt,
        detail: request.receivedAt ? formatDate(request.receivedAt) : undefined,
      },
      {
        label: "Installed",
        done: !!request.installedAt,
        detail: request.installedAt ? formatDate(request.installedAt) : undefined,
      },
      {
        label: "Demonstration Done",
        done: !!request.demonstratedAt,
        detail: request.demonstratedAt ? formatDate(request.demonstratedAt) : undefined,
      },
      {
        label: s === "NOT_SATISFIED" ? "Not Satisfied" : "Satisfied",
        done: satisfactionDone,
        detail: request.satisfiedAt ? formatDate(request.satisfiedAt) : undefined,
      },
    ];

    let delState: StepState = isRejected ? "stopped" : "upcoming";
    let delSubtitle = isRejected ? "Stopped." : "Waiting for Gate Pass dispatch.";
    let delReason: string | undefined;
    let delActor: string | undefined;
    let delTime: string | undefined;

    if (s === "GATE_PASS_ISSUED") {
      delState = "active";
      delSubtitle = "Out for delivery to department — awaiting HOD to mark Received.";
    } else if (s === "GOODS_RECEIVED") {
      delState = "active";
      delSubtitle = "Marked Received by HOD — awaiting installation confirmation.";
      delActor = request.receivedByName;
      delTime = request.receivedAt ? formatDateTime(request.receivedAt) : undefined;
    } else if (s === "GOODS_INSTALLED") {
      delState = "active";
      delSubtitle = "Marked Installed by HOD — awaiting demonstration completion.";
      delActor = request.installedByName;
      delTime = request.installedAt ? formatDateTime(request.installedAt) : undefined;
    } else if (s === "DEMO_COMPLETED") {
      delState = "active";
      delSubtitle = "Demonstration completed — waiting for HOD Satisfied / Not Satisfied confirmation.";
      delActor = request.demonstratedByName;
      delTime = request.demonstratedAt ? formatDateTime(request.demonstratedAt) : undefined;
    } else if (s === "NOT_SATISFIED") {
      delState = "hold";
      delSubtitle = "On Hold — Department marked Not Satisfied. GRN is paused until resolved and marked Satisfied.";
      delReason = request.notSatisfiedReason;
      delActor = request.notSatisfiedByName;
      delTime = request.notSatisfiedAt ? formatDateTime(request.notSatisfiedAt) : undefined;
    } else if (satisfactionDone) {
      delState = "done";
      delSubtitle = "Goods received, installed, demonstrated, and confirmed Satisfied.";
      delActor = request.satisfiedByName;
      delTime = request.satisfiedAt ? formatDateTime(request.satisfiedAt) : undefined;
    }

    steps.push({
      id: "delivery",
      title: "Delivery, Installation & Satisfaction",
      state: delState,
      subtitle: delSubtitle,
      reason: delReason,
      actor: delActor,
      timestamp: delTime,
      subCheckpoints: dispatchedWithGatePass ? subCheckpoints : undefined,
    });
  } else {
    let ngState: StepState = isRejected ? "stopped" : "upcoming";
    let ngSubtitle = isRejected ? "Stopped." : "Pending Finance approval.";
    let ngReason: string | undefined;
    let ngActor: string | undefined;
    let ngTime: string | undefined;

    if (s === "APPROVED") {
      ngState = "active";
      ngSubtitle = "Work in progress — awaiting HOD confirmation (Satisfied or Not Satisfied).";
    } else if (s === "NOT_SATISFIED") {
      ngState = "hold";
      ngSubtitle = "On Hold — Department marked work Not Satisfied. GRN stays paused until marked Satisfied.";
      ngReason = request.notSatisfiedReason;
      ngActor = request.notSatisfiedByName;
      ngTime = request.notSatisfiedAt ? formatDateTime(request.notSatisfiedAt) : undefined;
    } else if (satisfactionDone) {
      ngState = "done";
      ngSubtitle = "Work completed and confirmed Satisfied by HOD.";
      ngActor = request.satisfiedByName;
      ngTime = request.satisfiedAt ? formatDateTime(request.satisfiedAt) : undefined;
    }

    steps.push({
      id: "work_done",
      title: "Work Completion & Satisfaction",
      state: ngState,
      subtitle: ngSubtitle,
      reason: ngReason,
      actor: ngActor,
      timestamp: ngTime,
    });
  }

  // 7. GRN & Principal Acceptance
  const grnLinks = request.grnUrl
    ? [{ label: request.grnFileName ?? "View GRN Document", url: request.grnUrl }]
    : undefined;
  let grnState: StepState = isRejected ? "stopped" : "upcoming";
  let grnSubtitle = isRejected ? "Stopped." : "Unlocked once HOD confirms Satisfied.";
  let grnActor: string | undefined;
  let grnTime: string | undefined;

  if (s === "AWAITING_GRN") {
    grnState = "active";
    grnSubtitle = "Satisfied — waiting for HOD to prepare and submit the GRN.";
  } else if (s === "GRN_PENDING_PRINCIPAL") {
    grnState = "active";
    grnSubtitle = `GRN #${request.grnNumber ?? ""} submitted — waiting for Principal / VP acceptance.`;
    grnActor = request.grnUploadedByName;
    grnTime = request.grnUploadedAt ? formatDateTime(request.grnUploadedAt) : undefined;
  } else if (s === "COMPLETED") {
    grnState = "done";
    grnSubtitle = `GRN #${request.grnNumber ?? ""} accepted & shared with ${
      isGoods ? "Purchase Department" : "Finance"
    }. Order Completed!`;
    grnActor = request.grnAcceptedByName;
    grnTime = request.grnAcceptedAt ? formatDateTime(request.grnAcceptedAt) : undefined;
  }

  steps.push({
    id: "grn",
    title: "GRN Prepared & Completed",
    state: grnState,
    subtitle: grnSubtitle,
    actor: grnActor,
    timestamp: grnTime,
    links: grnLinks,
  });

  return steps;
}

export function IndentOrderTimeline({
  request,
  viewerRole,
  onHodEditResubmit,
}: IndentOrderTimelineProps) {
  const [showRawLog, setShowRawLog] = useState(false);
  const steps = buildSteps(request, viewerRole, onHodEditResubmit);

  const s = request.status;
  const headerBadge =
    s === "COMPLETED" ? (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
        Completed
      </Badge>
    ) : REJECTED_STATUSES.has(s) ? (
      <Badge className="bg-red-100 text-red-800 border-red-200 hover:bg-red-100">
        Stopped — Rejected
      </Badge>
    ) : HOLD_STATUSES.has(s) ? (
      <Badge className="bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-100">
        On Hold
      </Badge>
    ) : (
      <Badge className="bg-blue-100 text-blue-800 border-blue-200 hover:bg-blue-100">
        In Progress
      </Badge>
    );

  return (
    <Card>
      <CardHeader className="pb-4 flex flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-primary" />
          <CardTitle className="text-base">Indent Tracking Timeline</CardTitle>
        </div>
        {headerBadge}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative pl-1">
          {steps.map((step, index) => {
            const isLast = index === steps.length - 1;
            const nextState = steps[index + 1]?.state;

            const lineColor =
              step.state === "done" && (nextState === "done" || nextState === "active" || nextState === "hold" || nextState === "rejected")
                ? "bg-emerald-500"
                : step.state === "rejected"
                  ? "bg-red-200"
                  : "bg-muted-foreground/20";

            return (
              <div key={step.id} className="relative flex gap-4 pb-6 last:pb-0">
                {/* Vertical connector line */}
                {!isLast && (
                  <div
                    aria-hidden
                    className={cn(
                      "absolute left-[13px] top-7 bottom-0 w-0.5",
                      lineColor
                    )}
                  />
                )}

                {/* Node icon */}
                <div className="relative z-10 shrink-0 mt-0.5">
                  {step.state === "done" && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm">
                      <Check className="h-4 w-4" />
                    </span>
                  )}
                  {step.state === "active" && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white ring-4 ring-blue-100 shadow-sm">
                      <Clock className="h-4 w-4" />
                    </span>
                  )}
                  {step.state === "hold" && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-white ring-4 ring-amber-100 shadow-sm">
                      <PauseCircle className="h-4 w-4" />
                    </span>
                  )}
                  {step.state === "rejected" && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-red-600 text-white ring-4 ring-red-100 shadow-sm">
                      <X className="h-4 w-4" />
                    </span>
                  )}
                  {(step.state === "upcoming" || step.state === "stopped") && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-muted-foreground/30 bg-background text-muted-foreground/50">
                      <Circle className="h-2.5 w-2.5 fill-current" />
                    </span>
                  )}
                </div>

                {/* Step body */}
                <div className="flex-1 min-w-0 pt-0.5 space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p
                      className={cn(
                        "text-sm font-semibold",
                        step.state === "rejected" && "text-red-700",
                        step.state === "hold" && "text-amber-800",
                        step.state === "active" && "text-blue-700",
                        (step.state === "upcoming" || step.state === "stopped") && "text-muted-foreground font-medium"
                      )}
                    >
                      {step.title}
                    </p>
                    {step.timestamp && (
                      <span className="text-xs text-muted-foreground shrink-0">
                        {step.timestamp}
                      </span>
                    )}
                  </div>

                  {step.subtitle && (
                    <p
                      className={cn(
                        "text-xs",
                        step.state === "upcoming" || step.state === "stopped"
                          ? "text-muted-foreground/70"
                          : "text-muted-foreground"
                      )}
                    >
                      {step.subtitle}
                    </p>
                  )}

                  {step.actor && (
                    <p className="text-xs text-muted-foreground">
                      Updated by <span className="font-medium text-foreground">{step.actor}</span>
                    </p>
                  )}

                  {step.reason && (
                    <div
                      className={cn(
                        "rounded-md border p-2.5 text-xs mt-1",
                        step.state === "rejected"
                          ? "border-red-300 bg-red-50 text-red-900"
                          : "border-amber-300 bg-amber-50 text-amber-950"
                      )}
                    >
                      <span className="font-semibold">Reason: </span>
                      {step.reason}
                    </div>
                  )}

                  {step.actionLabel && step.onAction && (
                    <div className="pt-1">
                      <Button size="sm" onClick={step.onAction}>
                        <Pencil className="h-3.5 w-3.5 mr-1" />
                        {step.actionLabel}
                      </Button>
                    </div>
                  )}

                  {step.details && (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 rounded-md border bg-muted/20 p-2.5 text-[11px] mt-1">
                      {step.details.map((d) => (
                        <div key={d.label} className={d.label === "Material" || d.label === "Other Info" ? "col-span-2 sm:col-span-3" : ""}>
                          <span className="text-muted-foreground">{d.label}: </span>
                          <span className="font-medium text-foreground">{d.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {step.subCheckpoints && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {step.subCheckpoints.map((cp) => (
                        <Badge
                          key={cp.label}
                          variant="outline"
                          className={cn(
                            "text-[11px]",
                            cp.label === "Not Satisfied"
                              ? "border-rose-300 bg-rose-50 text-rose-800"
                              : cp.done
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                : "text-muted-foreground"
                          )}
                        >
                          {cp.done ? "✓ " : "○ "}
                          {cp.label}
                          {cp.detail ? ` (${cp.detail})` : ""}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {step.links && (
                    <div className="flex flex-wrap gap-3 pt-1">
                      {step.links.map((lk) => (
                        <a
                          key={lk.url}
                          href={lk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-primary underline font-medium"
                        >
                          {lk.label}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {(request.history ?? []).length > 0 && (
          <div className="pt-2 border-t">
            <button
              type="button"
              onClick={() => setShowRawLog((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {showRawLog ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {showRawLog
                ? "Hide detailed activity log"
                : `View detailed activity log (${request.history.length} events)`}
            </button>

            {showRawLog && (
              <div className="mt-3 space-y-2 rounded-md border bg-muted/20 p-3">
                {request.history.map((entry, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-2 text-xs border-b last:border-b-0 pb-2 last:pb-0"
                  >
                    <div>
                      <p className="font-medium">
                        {INDENT_STATUS_LABELS[entry.action] ?? entry.action}
                      </p>
                      <p className="text-muted-foreground">
                        {entry.byName} ({entry.byRole})
                      </p>
                      {entry.remarks && <p className="mt-0.5">{entry.remarks}</p>}
                    </div>
                    <span className="text-muted-foreground shrink-0">
                      {formatDateTime(entry.at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
