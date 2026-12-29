import Link from "next/link";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { hhmmMinus } from "@/lib/gatePasses/rules";
import type { GatePassView } from "@/lib/gatePasses/types";
import { cn, formatTime12h } from "@/lib/utils";
import { absentNote, periodsText, permissionNote, timeRange } from "./format";
import { GatePassStatusBadge } from "./StatusBadge";

/** Where today's open pass stands, and the one thing to do next. */
export function TodayPass({ pass }: { pass: GatePassView }) {
  const approved = pass.status === "APPROVED";
  const leaveFrom = formatTime12h(hhmmMinus(pass.fromTime, pass.graceMinutes ?? 0));
  const steps = [
    { label: "Requested", done: true },
    { label: approved ? `Approved${pass.decidedBy ? ` by ${pass.decidedBy.name}` : ""}` : "Waiting for Approval", done: approved },
    { label: pass.isValidNow ? "Valid Now" : `Leave from ${leaveFrom}`, done: pass.isValidNow },
  ];
  return (
    <Card className="space-y-4 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Today&apos;s Gate Pass</h2>
          <p className="text-sm text-muted-foreground">
            {pass.periods?.length ? `${periodsText(pass.periods.map((p) => p.period))}, ` : ""}{timeRange(pass.fromTime, pass.toTime)}
          </p>
        </div>
        <GatePassStatusBadge status={pass.status} expired={pass.isExpired} />
      </div>

      <ol className="grid gap-2 sm:grid-cols-3" aria-label="Progress">
        {steps.map((s, i) => (
          <li key={s.label} className={cn("flex min-w-0 items-center gap-2 rounded-md border p-3 text-sm", s.done ? "border-primary/20 bg-primary/10 font-medium text-primary" : "bg-muted text-muted-foreground")}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-current text-xs" aria-hidden>{s.done ? <Check className="size-4" /> : i + 1}</span>
            <span className="min-w-0 break-words">{s.label}<span className="sr-only">{s.done ? " (done)" : " (not yet)"}</span></span>
          </li>
        ))}
      </ol>

      <p className="text-sm">
        {approved
          ? pass.isValidNow ? "Show this pass at the gate to leave." : `Your pass is approved. Show it at the gate from ${leaveFrom}.`
          : `Do not leave yet. If nobody decides by ${formatTime12h(pass.fromTime)}, when the first period starts, the request expires.`}
      </p>
      {approved && <p className="text-xs text-muted-foreground">{[permissionNote(pass), absentNote(pass)].filter(Boolean).join(" ")}</p>}

      <Button asChild className="w-full sm:w-auto" variant={approved ? "default" : "outline"}>
        <Link href={`/student/gate-pass/${pass.id}`}>{approved ? "Show Gate Pass" : "View or Cancel Request"}</Link>
      </Button>
    </Card>
  );
}

/** Shown above the form when today's last request did not go through, so the form's return is explained. */
export function LastOutcome({ pass }: { pass: GatePassView }) {
  const text = pass.status === "REJECTED" ? `Your last request was rejected${pass.decidedBy ? ` by ${pass.decidedBy.name}` : ""}${pass.remark ? `: ${pass.remark}` : ""}.`
    : pass.status === "REVOKED" ? `Your last pass was revoked${pass.decidedBy ? ` by ${pass.decidedBy.name}` : ""}${pass.remark ? `: ${pass.remark}` : ""}.`
      : pass.status === "EXPIRED" || (pass.status === "PENDING" && pass.isExpired) ? "Your last request was not decided in time and has expired."
        : null;
  if (!text) return null;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="status">
      <X className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0 break-words">{text} You can raise a new one below.</p>
    </div>
  );
}
