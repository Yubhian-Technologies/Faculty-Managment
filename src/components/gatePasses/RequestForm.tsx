"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { REASON_MAX } from "@/lib/gatePasses/rules";
import { raisePass } from "./api";

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Leave At = now, Valid Until = two hours later (never past 23:59). */
function defaults() {
  const now = new Date();
  const end = new Date(now.getTime() + 2 * 3_600_000);
  return { from: hhmm(now), to: end.getDate() !== now.getDate() ? "23:59" : hhmm(end) };
}

export function RequestForm({ onRaised }: { onRaised?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [{ from, to }, setTimes] = useState(defaults);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const pass = await raisePass({ reason, fromTime: from, toTime: to });
      toast({ title: "Gate pass requested." });
      setReason("");
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
      onRaised?.(pass.id);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to raise the gate pass." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes", "status"] }); // the reason may now be on screen instead of the form
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <p className="text-sm text-muted-foreground">
        For Day Scholars leaving college today. Your HOD, class in-charge or mentor decides. Show the approved pass at the gate. A gate pass does not give you attendance for the periods you miss.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="gp-reason">Reason</Label>
        <Textarea id="gp-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={3} required />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="gp-from">Leave At</Label>
          <Input id="gp-from" type="time" value={from} onChange={(e) => setTimes((t) => ({ ...t, from: e.target.value }))} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gp-to">Valid Until</Label>
          <Input id="gp-to" type="time" value={to} onChange={(e) => setTimes((t) => ({ ...t, to: e.target.value }))} required />
        </div>
      </div>
      <Button type="submit" disabled={busy || reason.trim().length < 3}>{busy ? "Requesting..." : "Request Gate Pass"}</Button>
    </form>
  );
}
