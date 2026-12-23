import { Badge } from "@/components/ui/badge";
import { BUDGET_REQUEST_STATUS_LABELS, WORKFLOW_STATUS_LABELS } from "@/types";
import type { WorkflowStatus, CandidateStatus, BudgetRequestStatus } from "@/types";
import { cn } from "@/lib/utils";

type Status = WorkflowStatus | CandidateStatus | BudgetRequestStatus | string;

const variantMap: Record<string, string> = {
  PENDING: "pending",
  PENDING_HR: "pending",
  PENDING_ADMIN: "modified",
  APPROVED: "approved",
  REJECTED: "rejected",
  MODIFIED: "modified",
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
  WAITLISTED: "waitlisted",
  SHORTLISTED: "in_progress",
  SELECTED: "approved",
  OFFER_PENDING: "modified",
  OFFER_SENT: "completed",
  ARRIVED: "approved",
  // Budget request statuses
  PENDING_SUBMISSION: "pending",
  PENDING_PRINCIPAL_VERIFICATION: "pending",
  PRINCIPAL_ACCEPTED: "waitlisted",
  RETURNED_TO_HOD: "modified",
  L1_FROZEN: "in_progress",
  PRINCIPAL_REJECTED: "rejected",
  FINANCE_APPROVED: "approved",
  FINANCE_REJECTED: "rejected",
  PENDING_MANAGEMENT_APPROVAL: "pending",
  RETURNED_TO_PRINCIPAL: "modified",
  MANAGEMENT_REJECTED: "rejected",
};

interface StatusBadgeProps {
  status: Status;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const variant = (variantMap[status] ?? "default") as Parameters<typeof Badge>[0]["variant"];
  const label =
    WORKFLOW_STATUS_LABELS[status as WorkflowStatus] ??
    BUDGET_REQUEST_STATUS_LABELS[status as BudgetRequestStatus] ??
    status;

  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}
