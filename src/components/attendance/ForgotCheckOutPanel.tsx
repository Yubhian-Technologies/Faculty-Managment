"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { dmy, formatDateTime } from "@/lib/utils";

// Forgot Check-Out (lib/attendance/forgotCheckOut.ts): reasons sent at the next check-in for a day with no check-out.
// The HOD / Principal / VP / College Office accept (the day becomes Present) or reject with a remark (stays Absent).
// A Functional Unit member's request is shown read-only here - the unit head decides it.

export interface ForgotRow {
  id: string; uid: string; name: string; department: string; role: string; date: string; checkIn: string; reason: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED"; submittedAt: string | null; decidedByName?: string; decidedAt: string | null;
  remark?: string; unitName: string | null; canDecide: boolean;
}

const API = "/api/college/attendance/forgot-check-out";
const STATUS: Record<ForgotRow["status"], string> = { PENDING: "Waiting", ACCEPTED: "Accepted", REJECTED: "Not Accepted" };

export function ForgotCheckOutPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["attendance", "forgot-check-out", "list"],
    queryFn: async () => {
      const res = await fetch(API);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Unable to load the requests.");
      return body.requests as ForgotRow[];
    },
  });
  const rows = q.data ?? null;
  const error = q.isError ? (q.error as Error).message : "";
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [remark, setRemark] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = () => qc.invalidateQueries({ queryKey: ["attendance", "forgot-check-out", "list"] });

  const waiting = useMemo(() => (rows ?? []).filter((r) => r.status === "PENDING"), [rows]);
  const shown = tab === "waiting" ? waiting : (rows ?? []).filter((r) => r.status !== "PENDING");
  const decidable = waiting.filter((r) => r.canDecide);

  async function decide(ids: string[], action: "ACCEPT" | "REJECT", note = "") {
    if (action === "REJECT" && note.trim().length < 3) { toast({ title: "Enter a remark to reject.", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const res = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, action, remark: note }) });
      const body = await res.json() as { error?: string; decided?: string[]; failed?: { id: string; error: string }[] };
      if (!res.ok) throw new Error(body.error ?? "Unable to save the decision.");
      const n = body.decided?.length ?? 0;
      toast({ title: action === "ACCEPT" ? `${n === 1 ? "Reason" : `${n} reasons`} accepted.` : "Reason not accepted." });
      if (body.failed?.length) toast({ title: `${body.failed.length} not decided: ${body.failed[0].error}`, variant: "destructive" });
      setPicked(new Set());
      await load();
    } catch (e) {
      toast({ title: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Faculty who checked in but didn&apos;t check out give a reason at their next check-in. The day stays Absent until you accept it.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          options={[{ key: "waiting", label: `Waiting (${waiting.length})` }, { key: "decided", label: "Decided (60 Days)" }]}
          value={tab}
          onChange={(k) => setTab(k as "waiting" | "decided")}
        />
        {tab === "waiting" && decidable.length > 1 && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setPicked(picked.size === decidable.length ? new Set() : new Set(decidable.map((r) => r.id)))}>
              {picked.size === decidable.length ? "Clear Selection" : "Select All"}
            </Button>
            <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void decide([...picked], "ACCEPT")}>
              <Check className="mr-1 h-4 w-4" />Accept Selected ({picked.size})
            </Button>
          </div>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          {tab === "waiting" ? "No forgot check-out reason is waiting." : "Nothing decided in the last 60 days."}
        </p>
      ) : shown.map((r) => (
        <Card key={r.id}>
          <CardContent className="flex flex-wrap items-start gap-3 pt-6 text-sm">
            {r.canDecide && decidable.length > 1 && (
              <input
                type="checkbox"
                aria-label={`Select ${r.name}, ${dmy(r.date)}`}
                className="mt-1 h-4 w-4"
                checked={picked.has(r.id)}
                onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}
              />
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold">{r.name} <span className="font-normal text-muted-foreground">· {r.department}</span></p>
              <p>{dmy(r.date)} · checked in at {r.checkIn}, no check-out</p>
              <p className="text-muted-foreground">Reason: {r.reason}</p>
              {r.submittedAt && <p className="text-xs text-muted-foreground">Sent {formatDateTime(new Date(r.submittedAt))}</p>}
              {r.unitName && r.status === "PENDING" && <p className="text-xs text-amber-700">With the unit head of {r.unitName} - you can view it but not decide it.</p>}
              {r.decidedByName && (
                <p className="text-xs">{STATUS[r.status]} by {r.decidedByName}{r.decidedAt ? ` on ${formatDateTime(new Date(r.decidedAt))}` : ""}{r.remark ? ` - ${r.remark}` : ""}</p>
              )}
            </div>
            {r.canDecide ? (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <Input className="sm:w-56" value={remark[r.id] ?? ""} onChange={(e) => setRemark((m) => ({ ...m, [r.id]: e.target.value }))} placeholder="Remark (needed to reject)" />
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void decide([r.id], "REJECT", remark[r.id] ?? "")}><X className="mr-1 h-4 w-4" />Reject</Button>
                <Button size="sm" disabled={busy} onClick={() => void decide([r.id], "ACCEPT")}><Check className="mr-1 h-4 w-4" />Accept</Button>
              </div>
            ) : (
              <span className="rounded-full border px-2 py-0.5 text-xs">{STATUS[r.status]}</span>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
