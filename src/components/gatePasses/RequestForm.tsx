"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { nextPick } from "@/lib/gatePasses/pick";
import { GRACE_MAX, REASON_MAX } from "@/lib/gatePasses/rules";
import { Input } from "@/components/ui/input";
import type { GatePassPeriodChoice } from "@/lib/gatePasses/types";
import { raisePass } from "./api";

export function RequestForm({ periods, onRaised }: { periods: GatePassPeriodChoice[]; onRaised?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [grace, setGrace] = useState("");
  const [busy, setBusy] = useState(false);
  const graceNumber = grace.trim() === "" ? 0 : Number(grace);
  const graceBad = !Number.isInteger(graceNumber) || graceNumber < 0 || graceNumber > GRACE_MAX;

  // A period that has started since the page loaded can no longer be given away, so it drops out of the pick.
  const started = new Set(periods.filter((p) => p.started).map((p) => p.period));
  const chosen = picked.filter((n) => !started.has(n));
  const first = periods.find((p) => p.period === chosen[0]);
  const last = periods.find((p) => p.period === chosen[chosen.length - 1]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const pass = await raisePass({ reason, periods: chosen, ...(graceNumber > 0 ? { graceMinutes: graceNumber } : {}) });
      toast({ title: "Gate pass requested." });
      setReason("");
      setGrace("");
      setPicked([]);
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
      onRaised?.(pass.id);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to raise the gate pass." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes", "status"] }); // a period may have started, or the reason may now be on screen instead of the form
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <p className="text-sm text-muted-foreground">
        For Day Scholars leaving college today. Pick the periods you will be out for - one continuous stretch, and only periods that have not started.
        Your HOD, class in-charge or counsellor decides. Once approved, those periods are marked absent and cannot be changed. If you withdraw the pass (or it is revoked) part-way through, the periods that have already started stay absent and the rest are released.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="gp-reason">Reason</Label>
        <Textarea id="gp-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={3} required />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Periods</legend>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Today's periods">
          {periods.map((p) => {
            const on = chosen.includes(p.period);
            return (
              <li key={p.period}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  disabled={p.started}
                  onClick={() => setPicked(nextPick(chosen, p.period))}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors ${on ? "border-primary bg-primary/10 font-medium" : "bg-background hover:bg-muted/50"} ${p.started ? "cursor-not-allowed opacity-50" : ""}`}
                >
                  <span>Period {p.period}</span>
                  <span className="text-muted-foreground tabular-nums">{p.startTime} - {p.endTime}{p.started ? " (started)" : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-sm" aria-live="polite">
          {first && last
            ? <>Out from <strong>{first.startTime}</strong> to <strong>{last.endTime}</strong> ({chosen.length === 1 ? `Period ${chosen[0]}` : `Periods ${chosen[0]} to ${chosen[chosen.length - 1]}`}).</>
            : <span className="text-muted-foreground">No period picked yet.</span>}
        </p>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="gp-grace">Grace period - leave early by (minutes, optional)</Label>
        <Input id="gp-grace" type="number" inputMode="numeric" min={0} max={GRACE_MAX} step={1} value={grace} onChange={(e) => setGrace(e.target.value)} className="w-32" placeholder="0" />
        <p className="text-xs text-muted-foreground">
          How many minutes before your first period starts you may leave (up to {GRACE_MAX}). For example, 20 lets you go out 20 minutes early. Your approver sees it and may keep or change it.
          {graceBad && <span className="text-red-600"> Enter whole minutes from 0 to {GRACE_MAX}.</span>}
        </p>
      </div>
      <Button type="submit" disabled={busy || graceBad || reason.trim().length < 3 || chosen.length === 0}>{busy ? "Requesting..." : "Request Gate Pass"}</Button>
    </form>
  );
}
