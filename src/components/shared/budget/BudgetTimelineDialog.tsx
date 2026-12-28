"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  ExternalLink,
  History,
  PauseCircle,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn, formatCurrency, formatDateTime } from "@/lib/utils";
import {
  BUDGET_REQUEST_STATUS_LABELS,
  budgetRequestTotal,
  type BudgetApprovalAction,
  type BudgetRequest,
  type BudgetRequestStatus,
} from "@/types";

type StepState = "done" | "active" | "hold" | "rejected" | "upcoming" | "stopped";

interface TimelineStep {
  id: string;
  title: string;
  state: StepState;
  subtitle?: string;
  actor?: string;
  timestamp?: string;
  reason?: string;
  links?: Array<{ label: string; url: string }>;
}

const REJECTED_STATUSES = new Set<BudgetRequestStatus>([
  "PRINCIPAL_REJECTED",
  "FINANCE_REJECTED",
  "MANAGEMENT_REJECTED",
]);

const HOLD_STATUSES = new Set<BudgetRequestStatus>([
  "RETURNED_TO_HOD",
  "RETURNED_TO_PRINCIPAL",
]);

function latestEntry(
  history: BudgetApprovalAction[] | undefined,
  ...actions: BudgetRequestStatus[]
): BudgetApprovalAction | undefined {
  const set = new Set<BudgetRequestStatus>(actions);
  return [...(history ?? [])].reverse().find((h) => set.has(h.action));
}

function buildBudgetSteps(request: BudgetRequest): TimelineStep[] {
  const history = request.history ?? [];
  const s = request.status;

  if (request.isEmergency) {
    const steps: TimelineStep[] = [];
    const passedManagement =
      s === "L1_FROZEN" || s === "FINANCE_APPROVED" || s === "FINANCE_REJECTED";
    const mgmtApprove = latestEntry(history, "L1_FROZEN");
    const mgmtReturn = latestEntry(history, "RETURNED_TO_PRINCIPAL");
    const mgmtReject = latestEntry(history, "MANAGEMENT_REJECTED");

    // 1. Raised by Principal / VP
    steps.push({
      id: "raised",
      title: "Emergency Budget Request Raised",
      state: "done",
      subtitle: `${request.department} · ${request.emergencyType === "GOODS" ? "Goods (Non-Recurring)" : "Non-Goods (Recurring)"} · ${formatCurrency(budgetRequestTotal(request))}`,
      actor: request.hodName,
      timestamp: formatDateTime(request.createdAt),
    });

    // 2. Management Approval
    let mgmtState: StepState = "upcoming";
    let mgmtSubtitle = "";
    let mgmtReason: string | undefined;
    let mgmtActor: string | undefined;
    let mgmtTime: string | undefined;

    if (s === "PENDING_MANAGEMENT_APPROVAL") {
      mgmtState = "active";
      mgmtSubtitle = "Waiting for Management approval.";
    } else if (s === "RETURNED_TO_PRINCIPAL") {
      mgmtState = "hold";
      mgmtSubtitle = "On Hold — Returned to requester for edits.";
      mgmtReason = mgmtReturn?.remarks;
      mgmtActor = mgmtReturn?.byName;
      mgmtTime = mgmtReturn?.at ? formatDateTime(mgmtReturn.at) : undefined;
    } else if (s === "MANAGEMENT_REJECTED") {
      mgmtState = "rejected";
      mgmtSubtitle = "Timeline Stopped — Rejected by Management.";
      mgmtReason = mgmtReject?.remarks;
      mgmtActor = mgmtReject?.byName;
      mgmtTime = mgmtReject?.at ? formatDateTime(mgmtReject.at) : undefined;
    } else if (passedManagement) {
      mgmtState = "done";
      mgmtSubtitle = "Approved by Management & forwarded to Finance.";
      mgmtActor = mgmtApprove?.byName;
      mgmtTime = mgmtApprove?.at ? formatDateTime(mgmtApprove.at) : undefined;
    }

    steps.push({
      id: "management",
      title: "Management Approval",
      state: mgmtState,
      subtitle: mgmtSubtitle,
      reason: mgmtReason,
      actor: mgmtActor,
      timestamp: mgmtTime,
    });

    // 3. Finance Approval
    const finApprove = latestEntry(history, "FINANCE_APPROVED");
    const finReject = latestEntry(history, "FINANCE_REJECTED");
    let finState: StepState = s === "MANAGEMENT_REJECTED" ? "stopped" : "upcoming";
    let finSubtitle =
      finState === "stopped"
        ? "Stopped due to Management rejection."
        : "Awaiting Management approval.";
    let finReason: string | undefined;
    let finActor: string | undefined;
    let finTime: string | undefined;

    if (s === "L1_FROZEN") {
      finState = "active";
      finSubtitle = "Waiting for Finance review & budget approval.";
    } else if (s === "FINANCE_REJECTED") {
      finState = "rejected";
      finSubtitle = "Timeline Stopped — Rejected by Finance.";
      finReason = finReject?.remarks;
      finActor = finReject?.byName;
      finTime = finReject?.at ? formatDateTime(finReject.at) : undefined;
    } else if (s === "FINANCE_APPROVED") {
      finState = "done";
      finSubtitle = "Approved by Finance & budget created.";
      finActor = finApprove?.byName;
      finTime = finApprove?.at ? formatDateTime(finApprove.at) : undefined;
    }

    steps.push({
      id: "finance",
      title: "Finance Review & Approval",
      state: finState,
      subtitle: finSubtitle,
      reason: finReason,
      actor: finActor,
      timestamp: finTime,
    });

    // 4. Non-Goods Emergency Report (optional final step once Finance approves)
    if (request.emergencyType === "NON_GOODS" && (s === "FINANCE_APPROVED" || !!request.reportFileUrl)) {
      steps.push({
        id: "report",
        title: "Finance Completion Report",
        state: request.reportFileUrl ? "done" : "active",
        subtitle: request.reportFileUrl
          ? "Report uploaded and shared with Principal / Vice Principal."
          : "Approved — awaiting report upload from Finance.",
        actor: request.reportUploadedByName,
        timestamp: request.reportUploadedAt ? formatDateTime(request.reportUploadedAt) : undefined,
        links: request.reportFileUrl
          ? [{ label: request.reportFileName ?? "View Report", url: request.reportFileUrl }]
          : undefined,
      });
    }

    return steps;
  }

  // Regular Department Budget flow:
  // HOD Draft/Submit -> Principal / VP Review -> Submitted to Finance (L1 Freeze) -> Finance Approval
  const steps: TimelineStep[] = [];
  const allSubmissions = history.filter((h) => h.action === "PENDING_PRINCIPAL_VERIFICATION");
  const latestSubmission = allSubmissions[allSubmissions.length - 1];
  const wasResubmitted = allSubmissions.length > 1;

  // 1. HOD Preparation & Submission
  if (s === "PENDING_SUBMISSION") {
    steps.push({
      id: "hod",
      title: "Department Budget Preparation",
      state: "active",
      subtitle: `Waiting for ${request.department} HOD to fill and submit items.`,
      actor: request.hodName,
      timestamp: formatDateTime(request.createdAt),
    });
  } else {
    steps.push({
      id: "hod",
      title: wasResubmitted ? "Submitted & Resubmitted by HOD" : "Submitted by HOD",
      state: "done",
      subtitle: `${request.department} · AY ${request.academicYear} · ${formatCurrency(budgetRequestTotal(request))}`,
      actor: latestSubmission?.byName ?? request.hodName,
      timestamp: formatDateTime(latestSubmission?.at ?? request.createdAt),
    });
  }

  // 2. Principal / VP Verification
  const passedPrincipal =
    s === "PRINCIPAL_ACCEPTED" ||
    s === "L1_FROZEN" ||
    s === "FINANCE_APPROVED" ||
    s === "FINANCE_REJECTED";
  const prinAccept = latestEntry(history, "PRINCIPAL_ACCEPTED", "L1_FROZEN");
  const prinReject = latestEntry(history, "PRINCIPAL_REJECTED");
  const prinReturn = latestEntry(history, "RETURNED_TO_HOD");

  let prinState: StepState = "upcoming";
  let prinSubtitle = "Awaiting HOD submission.";
  let prinReason: string | undefined;
  let prinActor: string | undefined;
  let prinTime: string | undefined;

  if (s === "PENDING_PRINCIPAL_VERIFICATION") {
    prinState = "active";
    prinSubtitle = wasResubmitted
      ? "Resubmitted after edits — waiting for Principal / Vice Principal review."
      : "Waiting for Principal / Vice Principal verification.";
  } else if (s === "RETURNED_TO_HOD") {
    prinState = "hold";
    prinSubtitle = "On Hold — Returned to HOD for changes.";
    prinReason = prinReturn?.remarks;
    prinActor = prinReturn?.byName;
    prinTime = prinReturn?.at ? formatDateTime(prinReturn.at) : undefined;
  } else if (s === "PRINCIPAL_REJECTED") {
    prinState = "rejected";
    prinSubtitle = "Timeline Stopped — Rejected by Principal / Vice Principal.";
    prinReason = prinReject?.remarks;
    prinActor = prinReject?.byName;
    prinTime = prinReject?.at ? formatDateTime(prinReject.at) : undefined;
  } else if (passedPrincipal) {
    prinState = "done";
    prinSubtitle = "Verified & accepted by Principal / Vice Principal.";
    prinActor = prinAccept?.byName;
    prinTime = prinAccept?.at ? formatDateTime(prinAccept.at) : undefined;
  }

  steps.push({
    id: "principal",
    title: "Principal / VP Verification",
    state: prinState,
    subtitle: prinSubtitle,
    reason: prinReason,
    actor: prinActor,
    timestamp: prinTime,
  });

  // 3. Submitted to Finance (L1 Freeze)
  const freezeEntry = latestEntry(history, "L1_FROZEN");
  const passedToFinance = s === "L1_FROZEN" || s === "FINANCE_APPROVED" || s === "FINANCE_REJECTED";

  let l1State: StepState =
    s === "PRINCIPAL_REJECTED"
      ? "stopped"
      : s === "RETURNED_TO_HOD"
        ? "hold"
        : "upcoming";
  let l1Subtitle =
    l1State === "stopped"
      ? "Stopped due to Principal rejection."
      : l1State === "hold"
        ? "Paused until HOD resubmits."
        : "Awaiting Principal verification.";
  let l1Actor: string | undefined;
  let l1Time: string | undefined;

  if (s === "PRINCIPAL_ACCEPTED") {
    l1State = "active";
    l1Subtitle = "Accepted by Principal — ready for batch submission to Finance.";
    l1Actor = prinAccept?.byName;
    l1Time = prinAccept?.at ? formatDateTime(prinAccept.at) : undefined;
  } else if (passedToFinance) {
    l1State = "done";
    l1Subtitle = "Submitted to Finance (Level 1 Freeze).";
    l1Actor = freezeEntry?.byName;
    l1Time = freezeEntry?.at ? formatDateTime(freezeEntry.at) : undefined;
  }

  steps.push({
    id: "l1-freeze",
    title: "Submitted to Finance (L1 Freeze)",
    state: l1State,
    subtitle: l1Subtitle,
    actor: l1Actor,
    timestamp: l1Time,
  });

  // 4. Finance Final Approval
  const finApprove = latestEntry(history, "FINANCE_APPROVED");
  const finReject = latestEntry(history, "FINANCE_REJECTED");

  let finState: StepState =
    s === "PRINCIPAL_REJECTED"
      ? "stopped"
      : s === "RETURNED_TO_HOD"
        ? "hold"
        : "upcoming";
  let finSubtitle =
    finState === "stopped"
      ? "Stopped prior to Finance stage."
      : finState === "hold"
        ? "Paused until returned budget is resubmitted."
        : "Awaiting submission to Finance.";
  let finReason: string | undefined;
  let finActor: string | undefined;
  let finTime: string | undefined;

  if (s === "L1_FROZEN") {
    finState = "active";
    finSubtitle = "Waiting for Finance review & fund allocation.";
  } else if (s === "FINANCE_REJECTED") {
    finState = "rejected";
    finSubtitle = "Timeline Stopped — Rejected by Finance.";
    finReason = finReject?.remarks;
    finActor = finReject?.byName;
    finTime = finReject?.at ? formatDateTime(finReject.at) : undefined;
  } else if (s === "FINANCE_APPROVED") {
    finState = "done";
    finSubtitle = "Approved by Finance — active department budget created.";
    finActor = finApprove?.byName;
    finTime = finApprove?.at ? formatDateTime(finApprove.at) : undefined;
  }

  steps.push({
    id: "finance",
    title: "Finance Approval & Allocation",
    state: finState,
    subtitle: finSubtitle,
    reason: finReason,
    actor: finActor,
    timestamp: finTime,
  });

  return steps;
}

export function BudgetOrderTimeline({ request }: { request: BudgetRequest }) {
  const [showRawLog, setShowRawLog] = useState(false);
  const steps = buildBudgetSteps(request);
  const s = request.status;

  const headerBadge =
    s === "FINANCE_APPROVED" ? (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
        Approved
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
        <div>
          <p className="text-sm font-semibold">{request.title}</p>
          <p className="text-xs text-muted-foreground">
            {request.department} · AY {request.academicYear} · {formatCurrency(budgetRequestTotal(request))}
          </p>
        </div>
        {headerBadge}
      </div>

      <div className="relative pl-1">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const nextState = steps[index + 1]?.state;

          const lineColor =
            step.state === "done" &&
            (nextState === "done" ||
              nextState === "active" ||
              nextState === "hold" ||
              nextState === "rejected")
              ? "bg-emerald-500"
              : step.state === "rejected"
                ? "bg-red-200"
                : "bg-muted-foreground/20";

          return (
            <div key={step.id} className="relative flex gap-4 pb-6 last:pb-0">
              {!isLast && (
                <div
                  aria-hidden
                  className={cn("absolute left-[13px] top-7 bottom-0 w-0.5", lineColor)}
                />
              )}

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

              <div className="flex-1 min-w-0 pt-0.5 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p
                    className={cn(
                      "text-sm font-semibold",
                      step.state === "rejected" && "text-red-700",
                      step.state === "hold" && "text-amber-800",
                      step.state === "active" && "text-blue-700",
                      (step.state === "upcoming" || step.state === "stopped") &&
                        "text-muted-foreground font-medium"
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
            {showRawLog ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            {showRawLog
              ? "Hide detailed activity log"
              : `View detailed activity log (${request.history.length} event${request.history.length === 1 ? "" : "s"})`}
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
                      {BUDGET_REQUEST_STATUS_LABELS[entry.action] ?? entry.action}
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
    </div>
  );
}

interface BudgetHistoryButtonProps {
  request: BudgetRequest;
  size?: "sm" | "default";
  variant?: "outline" | "ghost" | "secondary";
  label?: string;
}

export function BudgetHistoryButton({
  request,
  size = "sm",
  variant = "outline",
  label = "History",
}: BudgetHistoryButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        size={size}
        variant={variant}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <History className="h-3.5 w-3.5 mr-1.5" />
        {label}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-primary" />
              Budget Tracking Timeline
            </DialogTitle>
            <DialogDescription>
              Step-by-step approval progress and activity log for this budget request.
            </DialogDescription>
          </DialogHeader>
          <BudgetOrderTimeline request={request} />
        </DialogContent>
      </Dialog>
    </>
  );
}
