import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { INDENT_STATUS_LABELS, type IndentStatus } from "@/types";

const STATUS_STYLES: Record<IndentStatus, string> = {
  PENDING_PRINCIPAL_VERIFICATION: "bg-amber-100 text-amber-800 border-amber-200",
  PRINCIPAL_REJECTED: "bg-red-100 text-red-800 border-red-200",
  RETURNED_TO_HOD: "bg-orange-100 text-orange-800 border-orange-200",
  PENDING_MANAGEMENT_APPROVAL: "bg-purple-100 text-purple-800 border-purple-200",
  MANAGEMENT_REJECTED: "bg-red-100 text-red-800 border-red-200",
  PENDING_PURCHASE_REVIEW: "bg-yellow-100 text-yellow-800 border-yellow-200",
  PURCHASE_ACCEPTED: "bg-indigo-100 text-indigo-800 border-indigo-200",
  REJECTED_BY_PURCHASE: "bg-red-100 text-red-800 border-red-200",
  RETURNED_TO_PRINCIPAL: "bg-orange-100 text-orange-800 border-orange-200",
  PENDING_FINANCE_REVIEW: "bg-blue-100 text-blue-800 border-blue-200",
  RETURNED_TO_PURCHASE: "bg-orange-100 text-orange-800 border-orange-200",
  REJECTED: "bg-red-100 text-red-800 border-red-200",
  APPROVED: "bg-teal-100 text-teal-800 border-teal-200",
  PO_PENDING_FINANCE: "bg-blue-100 text-blue-800 border-blue-200",
  PO_RETURNED_TO_PURCHASE: "bg-orange-100 text-orange-800 border-orange-200",
  PO_APPROVED: "bg-cyan-100 text-cyan-800 border-cyan-200",
  GOODS_PURCHASED: "bg-cyan-100 text-cyan-800 border-cyan-200",
  GATE_PASS_ISSUED: "bg-sky-100 text-sky-800 border-sky-200",
  GOODS_RECEIVED: "bg-violet-100 text-violet-800 border-violet-200",
  GOODS_INSTALLED: "bg-purple-100 text-purple-800 border-purple-200",
  DEMO_COMPLETED: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200",
  NOT_SATISFIED: "bg-rose-100 text-rose-800 border-rose-200",
  AWAITING_GRN: "bg-lime-100 text-lime-800 border-lime-200",
  GRN_PENDING_PRINCIPAL: "bg-amber-100 text-amber-800 border-amber-200",
  COMPLETED: "bg-green-100 text-green-800 border-green-200",
};

export function IndentStatusBadge({ status, className }: { status: IndentStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("text-xs", STATUS_STYLES[status], className)}>
      {INDENT_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}
