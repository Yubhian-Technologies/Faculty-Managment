"use client";

import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Eye } from "lucide-react";
import { currentStage } from "@/lib/approvals/stateMachine";
import type { RequestStatus } from "@/lib/approvals/types";
import { CELL_STAGE_LABELS, type CellStage } from "@/lib/cells/types";
import { Pill, REQUEST_LABEL } from "./eventStatus";

// The approval route of a request (events and new forums), shown the same everywhere: a stepper (done ticked, current in
// primary), the status label, and the decision buttons.

type Routed = { status: RequestStatus; chain: string[]; stageIndex: number };
export const stageLabel = (s: string) => CELL_STAGE_LABELS[s as CellStage] ?? s;

/** Pending shows who it is waiting for; any other state shows its outcome. */
export function RequestStatusPill({ r }: { r: Routed }) {
  const stage = currentStage(r);
  const t = REQUEST_LABEL[r.status];
  return <Pill tone={t.tone}>{r.status === "PENDING" && stage ? `Awaiting ${stageLabel(stage)}` : t.text}</Pill>;
}

export function ApprovalStepper({ r }: { r: Routed }) {
  return (
    <ol className="flex flex-wrap items-center gap-y-2" aria-label="Approval route">
      {r.chain.map((stage, i) => {
        const done = r.status === "APPROVED" || i < r.stageIndex;
        const current = r.status === "PENDING" && i === r.stageIndex;
        const rejected = r.status === "REJECTED" && i === r.stageIndex;
        return (
          <li key={stage} className="flex items-center">
            {i > 0 && <span className={`mx-2 h-px w-6 ${done || current ? "bg-primary/40" : "bg-border"}`} aria-hidden />}
            <span className="flex items-center gap-2">
              <span className={`flex size-5 items-center justify-center rounded-full text-xs font-medium tabular-nums ${rejected ? "bg-destructive text-white" : done ? "bg-primary text-primary-foreground" : current ? "border-2 border-primary text-primary" : "border text-muted-foreground"}`}>
                {done ? <Check className="size-3" /> : rejected ? <X className="size-3" /> : i + 1}
              </span>
              <span className={`text-xs ${current ? "font-medium text-foreground" : rejected ? "font-medium text-destructive" : done ? "text-foreground" : "text-muted-foreground"}`}>{stageLabel(stage)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Approve / Reject for the person whose turn it is, Withdraw for whoever raised it, a note for someone who only watches. */
export function DecisionButtons({ r, canDecide, canCancel, viewOnly, onAct }: { r: Routed; canDecide: boolean; canCancel: boolean; viewOnly: boolean; onAct: (a: "APPROVE" | "REJECT" | "CANCEL") => void }) {
  if (r.status !== "PENDING") return null;
  return (
    <>
      {viewOnly && <span className="inline-flex items-center gap-2 text-xs text-muted-foreground"><Eye className="size-4" />View only</span>}
      {canCancel && <Button size="sm" variant="outline" onClick={() => onAct("CANCEL")}>Withdraw</Button>}
      {canDecide && <>
        <Button size="sm" variant="outline" onClick={() => onAct("REJECT")}>Reject</Button>
        <Button size="sm" onClick={() => onAct("APPROVE")}>Approve</Button>
      </>}
    </>
  );
}
