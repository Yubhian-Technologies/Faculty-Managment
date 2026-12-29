"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { GRACE_MAX } from "@/lib/gatePasses/rules";
import { toast } from "@/hooks/useToast";
import type { GatePassAction, GatePassView } from "@/lib/gatePasses/types";
import { dmy } from "@/lib/utils";
import { actOnPass, fetchMonthPasses, fetchPasses, type GatePassListView } from "./api";
import { periodsText, timeRange } from "./format";
import { GatePassStatusBadge } from "./StatusBadge";

// Shared by the HOD page (with the department's History tab) and the faculty page (class in-charge / counsellor).

type Tab = Exclude<GatePassListView, "mine">;
const EMPTY: Record<Tab, string> = {
  inbox: "No gate pass requests are awaiting your response.",
  approved: "No gate passes approved today.",
  department: "No gate passes in the last 7 days.",
};

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** The student's other passes this month, read only when the approver asks. */
function MonthHistory({ pass }: { pass: GatePassView }) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ["gate-passes", pass.id, "month"], queryFn: () => fetchMonthPasses(pass.id), enabled: open });
  const used = pass.usedThisMonth ?? 0;
  return (
    <div className="text-xs">
      <p className="text-muted-foreground">
        <span className={used >= 3 ? "font-medium text-amber-800" : undefined}>{used === 0 ? "First gate pass this month" : `${ordinal(used + 1)} gate pass this month`}</span>
        {" - "}
        <button type="button" className="min-h-10 font-medium text-primary underline-offset-4 hover:underline sm:min-h-0" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide History" : "View History"}</button>
      </p>
      {open && (
        <div className="mt-2 rounded-md border bg-muted p-3">
          {isLoading ? <p className="text-muted-foreground" aria-busy="true">Loading history...</p>
            : error ? <p className="text-destructive">{error instanceof Error ? error.message : "Unable to load the history."}</p>
              : !data?.length ? <p className="text-muted-foreground">No other requests this month.</p>
                : (
                  <ul className="space-y-2">
                    {data.map((h) => (
                      <li key={h.id} className="flex items-start justify-between gap-3">
                        <span className="min-w-0 break-words">{dmy(h.passDate)}{h.periods?.length ? `, ${periodsText(h.periods.map((x) => x.period))}` : ""} - {h.reason}</span>
                        <GatePassStatusBadge status={h.status} expired={h.isExpired} />
                      </li>
                    ))}
                  </ul>
                )}
        </div>
      )}
    </div>
  );
}

type Pending = { pass: GatePassView; action: "REJECT" | "REVOKE" };

export function ApproverInbox({ showDepartment }: { showDepartment: boolean }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("inbox");
  const [pending, setPending] = useState<Pending | null>(null);
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["gate-passes", tab], queryFn: () => fetchPasses(tab), refetchInterval: tab === "department" ? false : 60_000 });
  const tabs: [Tab, string][] = [["inbox", "Pending"], ["approved", "Approved Today"], ...(showDepartment ? [["department", "History"] as [Tab, string]] : [])];

  // The approver's grace per waiting pass: starts at what the student asked, and can be changed before approving.
  const [graceEdits, setGraceEdits] = useState<Record<string, string>>({});
  const graceFor = (p: GatePassView) => graceEdits[p.id] ?? String(p.graceMinutes ?? 0);
  const graceValue = (p: GatePassView) => (graceFor(p).trim() === "" ? 0 : Number(graceFor(p)));
  const graceInvalid = (p: GatePassView) => { const n = graceValue(p); return !Number.isInteger(n) || n < 0 || n > GRACE_MAX; };

  async function run(pass: GatePassView, action: GatePassAction, text?: string, graceMinutes?: number) {
    setBusy(true);
    try {
      await actOnPass(pass.id, action, text, graceMinutes);
      toast({ title: action === "APPROVE" ? "Gate pass approved." : action === "REJECT" ? "Gate pass rejected." : "Gate pass revoked." });
      setPending(null);
      setRemark("");
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the gate pass." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] }); // it may have been closed or decided meanwhile
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map(([id, label]) => (
          <Button key={id} role="tab" aria-selected={tab === id} variant={tab === id ? "default" : "outline"} size="sm" onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground" aria-busy="true">Loading gate passes...</p>
        : error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
            {error instanceof Error ? error.message : "Unable to load gate passes."} <button type="button" className="underline" onClick={() => refetch()}>Try again</button>
          </div>
        ) : !data?.length ? (
          <p className="rounded-xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground" role="status">{EMPTY[tab]}</p>
        ) : (
          <ul className="space-y-2">
            {data.map((p) => (
              <li key={p.id} className="space-y-2 rounded-xl border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{p.studentName} <span className="font-normal text-muted-foreground">({p.rollNumber})</span></p>
                    <p className="text-xs text-muted-foreground">{p.department}, Year {p.year}, Section {p.section} - {dmy(p.passDate)}, {timeRange(p.fromTime, p.toTime)}{p.periods?.length ? ` (${periodsText(p.periods.map((x) => x.period))})` : ""}</p>
                  </div>
                  <GatePassStatusBadge status={p.status} expired={p.isExpired} />
                </div>
                <p className="break-words text-sm">{p.reason}</p>
                {!!p.permissionPeriods?.length && (
                  <p className="text-xs text-primary">Approved permission covers {periodsText(p.permissionPeriods)}: attendance there follows the permission, not this pass.</p>
                )}
                {p.status === "PENDING" && !p.isExpired && p.refusedToday && (
                  <p className="break-words text-xs font-medium text-amber-800">
                    {`Asked again after an earlier request today was ${p.refusedToday.status === "REJECTED" ? "rejected" : "revoked"}${p.refusedToday.byName ? ` by ${p.refusedToday.byName}` : ""}${p.refusedToday.remark ? `: ${p.refusedToday.remark}` : ""}`}
                  </p>
                )}
                {p.status === "PENDING" && !p.isExpired && <MonthHistory pass={p} />}
                {!p.decidedBy && (p.status === "REJECTED" || p.status === "REVOKED") && p.remark && <p className="break-words text-xs text-muted-foreground">Closed by the system: {p.remark}</p>}
                {p.decidedBy && <p className="text-xs text-muted-foreground">{p.status === "REJECTED" ? "Rejected" : p.status === "REVOKED" ? "Revoked" : "Approved"} by {p.decidedBy.name}{p.remark ? `: ${p.remark}` : ""}{p.passNumber ? ` - ${p.passNumber}` : ""}</p>}
                {(p.graceMinutes ?? 0) > 0 && p.status !== "PENDING" && (
                  <p className="text-xs text-muted-foreground">
                    May leave {p.graceMinutes} min before the first period{p.requestedGraceMinutes !== undefined && p.requestedGraceMinutes !== p.graceMinutes ? ` (student asked for ${p.requestedGraceMinutes})` : ""}
                  </p>
                )}
                {!p.isExpired && p.status === "PENDING" && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <label htmlFor={`grace-${p.id}`} className="text-xs text-muted-foreground">Leave early by (min){p.requestedGraceMinutes ? ` - student asked ${p.requestedGraceMinutes}` : ""}</label>
                      <Input id={`grace-${p.id}`} type="number" inputMode="numeric" min={0} max={GRACE_MAX} step={1} className="h-8 w-24"
                        value={graceFor(p)} onChange={(e) => setGraceEdits((g) => ({ ...g, [p.id]: e.target.value }))} />
                    </div>
                    <Button size="sm" disabled={busy || graceInvalid(p)} onClick={() => run(p, "APPROVE", undefined, graceValue(p))}>Approve</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ pass: p, action: "REJECT" })}>Reject</Button>
                  </div>
                )}
                {!p.isExpired && p.status === "APPROVED" && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ pass: p, action: "REVOKE" })}>Revoke</Button>
                )}
              </li>
            ))}
          </ul>
        )}

      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) { setPending(null); setRemark(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.action === "REVOKE" ? "Revoke Gate Pass" : "Reject Gate Pass"}</DialogTitle>
            <DialogDescription>{pending?.pass.studentName} ({pending?.pass.rollNumber}). Enter a remark; the student will see it.</DialogDescription>
          </DialogHeader>
          <Textarea value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={300} rows={3} aria-label="Remark" />
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPending(null); setRemark(""); }}>Close</Button>
            <Button disabled={busy || remark.trim().length < 3} onClick={() => pending && run(pending.pass, pending.action, remark.trim())}>
              {pending?.action === "REVOKE" ? "Revoke" : "Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
