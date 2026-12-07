import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { currentStage } from "@/lib/approvals/stateMachine";
import type { RequestStatus } from "@/lib/approvals/types";
import { EVENT_REQUEST_STAGE_LABELS, type EventRequest, type EventRequestStage } from "@/lib/eventRequests/types";

// One status treatment for every list and card in the module. Always says WHO is next, not just "Pending".

export const stageLabel = (stage: string) => EVENT_REQUEST_STAGE_LABELS[stage as EventRequestStage] ?? stage;

const TREATMENT: Record<RequestStatus, { className: string; label: string }> = {
  PENDING: { className: "border-amber-200 bg-amber-50 text-amber-800", label: "Pending" },
  APPROVED: { className: "border-emerald-200 bg-emerald-50 text-emerald-800", label: "Approved" },
  REJECTED: { className: "border-red-200 bg-red-50 text-red-800", label: "Rejected" },
  CANCELLED: { className: "", label: "Withdrawn" },
  REVOKED: { className: "", label: "Revoked" },
};

export function StatusBadge({ request }: { request: Pick<EventRequest, "status" | "chain" | "stageIndex"> }) {
  const stage = currentStage(request);
  const t = TREATMENT[request.status];
  return (
    <Badge variant={request.status === "PENDING" || request.status === "APPROVED" || request.status === "REJECTED" ? "outline" : "secondary"} className={`text-xs rounded-md ${t.className}`}>
      {request.status === "PENDING" && stage ? `Awaiting ${stageLabel(stage)}` : t.label}
    </Badge>
  );
}

/** The approval route: each level, ticked once it has approved. */
export function Route({ request }: { request: Pick<EventRequest, "status" | "chain" | "stageIndex"> }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Approval route">
      {request.chain.map((stage, i) => {
        const done = request.status === "APPROVED" || i < request.stageIndex;
        const current = request.status === "PENDING" && i === request.stageIndex;
        const rejected = request.status === "REJECTED" && i === request.stageIndex;
        return (
          <li key={stage} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-muted-foreground" aria-hidden>→</span>}
            <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
              rejected ? "border-red-300 bg-red-50 text-red-800"
                : current ? "border-primary bg-primary/10 text-primary font-medium"
                  : done ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-transparent text-muted-foreground"}`}>
              {done && <Check className="h-3 w-3" aria-hidden />}
              {stageLabel(stage)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
