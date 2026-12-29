import { Badge } from "@/components/ui/badge";
import { GATE_PASS_STATUS_LABELS, type GatePassStatus } from "@/lib/gatePasses/types";

const TREATMENT: Record<GatePassStatus, string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REJECTED: "border-red-200 bg-red-50 text-red-800",
  CANCELLED: "",
  REVOKED: "border-red-200 bg-red-50 text-red-800",
  EXPIRED: "",
};

/** One status treatment for every list and card in the module. "Expired" = nobody decided in time; an approved pass whose time has passed reads "Approved, Over". */
export function GatePassStatusBadge({ status, expired }: { status: GatePassStatus; expired?: boolean }) {
  const open = status === "PENDING" || status === "APPROVED";
  return (
    <Badge variant={status === "CANCELLED" || status === "EXPIRED" || (open && expired) ? "secondary" : "outline"} className={`rounded-md text-xs ${open && expired ? "" : TREATMENT[status]}`}>
      {open && expired ? (status === "APPROVED" ? "Approved, Over" : "Expired") : GATE_PASS_STATUS_LABELS[status]}
    </Badge>
  );
}
