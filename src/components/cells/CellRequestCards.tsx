"use client";

import { Layers } from "lucide-react";
import { STATUTORY_BODY_NAME, type CellFormationRequest } from "@/lib/cells/types";
import { formatDateTime } from "@/lib/utils";
import { ApprovalStepper, DecisionButtons, RequestStatusPill } from "./ApprovalStepper";

// A request to form a new forum, in the same card pattern as an event: who and what on top, the facts, then the approval route
// and the buttons in the footer.

const Fact = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="min-w-0 space-y-1"><dt className="text-xs font-medium text-muted-foreground">{k}</dt><dd className="break-words text-sm">{children}</dd></div>;

export function FormationCard({ request: r, canDecide, canCancel, onAct }: { request: CellFormationRequest; canDecide: boolean; canCancel: boolean; onAct: (a: "APPROVE" | "REJECT" | "CANCEL") => void }) {
  const p = r.payload;
  const last = r.history[r.history.length - 1];
  return (
    <article className="space-y-4 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary" aria-hidden>{p.shortName.slice(0, 4).toUpperCase() || <Layers className="size-5" />}</span>
          <div className="min-w-0 space-y-1">
            <p className="text-xs text-muted-foreground">New forum under the {STATUTORY_BODY_NAME} · {p.facultyName}, {p.department} · {formatDateTime(new Date(r.createdAt))}</p>
            <h3 className="text-lg font-semibold leading-snug tracking-tight">{p.name} <span className="font-normal text-muted-foreground">({p.shortName})</span></h3>
          </div>
        </div>
        <RequestStatusPill r={r} />
      </div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2"><Fact k="Purpose">{p.purpose}</Fact><Fact k="Objectives and Planned Activities">{p.objectives}</Fact>{p.notes && <Fact k="Other Details">{p.notes}</Fact>}</dl>
      {r.status === "REJECTED" && last?.remark && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{last.remark}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <ApprovalStepper r={r} />
        <div className="flex flex-wrap items-center gap-2"><DecisionButtons r={r} canDecide={canDecide} canCancel={canCancel} viewOnly={false} onAct={onAct} /></div>
      </div>
    </article>
  );
}
