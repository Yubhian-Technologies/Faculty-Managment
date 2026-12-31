"use client";

import { useEffect, useState } from "react";
import { CalendarMinus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { MAX_DEDUCTION_DAYS, MAX_LATE_COUNT, lateDeductionText, type LateDeductionRule } from "@/lib/leave/lateDeductionRule";

// College Office > Staff Timings: the automatic Casual Leave deduction for late check-ins, on / off and its numbers.
// Every change is confirmed first (api/college/settings/late-deduction).
export function LateDeductionCard() {
  const [saved, setSaved] = useState<LateDeductionRule | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [lateCount, setLateCount] = useState("3");
  const [days, setDays] = useState("0.5");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const show = (r: LateDeductionRule) => { setSaved(r); setEnabled(r.enabled); setLateCount(String(r.lateCount)); setDays(String(r.days)); };

  useEffect(() => {
    fetch("/api/college/settings/late-deduction")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { rule: LateDeductionRule }) => show(d.rule))
      .catch(() => toast({ variant: "destructive", title: "Unable to load the late check-in rule." }));
  }, []);

  const next: LateDeductionRule = { enabled, lateCount: Number(lateCount), days: Number(days) };
  const valid = Number.isInteger(next.lateCount) && next.lateCount >= 1 && next.lateCount <= MAX_LATE_COUNT
    && next.days >= 0.5 && next.days <= MAX_DEDUCTION_DAYS && Number.isInteger(next.days * 2);
  const changed = !!saved && (saved.enabled !== next.enabled || saved.lateCount !== next.lateCount || saved.days !== next.days);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/late-deduction", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const j = (await res.json().catch(() => ({}))) as { rule?: LateDeductionRule; error?: string };
      if (!res.ok || !j.rule) { toast({ variant: "destructive", title: j.error ?? "Unable to save the late check-in rule." }); return; }
      show(j.rule);
      setConfirming(false);
      toast({ variant: "success", title: "Late check-in rule saved." });
    } catch {
      toast({ variant: "destructive", title: "Unable to save the late check-in rule. Check your connection and try again." });
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CalendarMinus className="h-4 w-4" />Late Check-In CL Deduction</CardTitle>
        <CardDescription>Deducts Casual Leave automatically when faculty or staff check in late.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch id="late-on" checked={enabled} onCheckedChange={setEnabled} disabled={!saved} />
          <Label htmlFor="late-on">{enabled ? "On" : "Off"}</Label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="late-count">Late Check-Ins</Label>
            <Input id="late-count" type="number" min={1} max={MAX_LATE_COUNT} step={1} value={lateCount} disabled={!enabled} onChange={(e) => setLateCount(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="late-days">CL Days Deducted</Label>
            <Input id="late-days" type="number" min={0.5} max={MAX_DEDUCTION_DAYS} step={0.5} value={days} disabled={!enabled} onChange={(e) => setDays(e.target.value)} />
          </div>
        </div>
        <p className="text-sm">{valid ? lateDeductionText(next) : <span className="text-destructive">Enter 1 to {MAX_LATE_COUNT} late check-ins, and 0.5 to {MAX_DEDUCTION_DAYS} days in half days.</span>}</p>
        <p className="text-xs text-muted-foreground">A change applies to check-ins from now on. Casual Leave already deducted stays as it is.</p>
        <Button onClick={() => setConfirming(true)} disabled={!valid || !changed}>Save</Button>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={saved && saved.enabled !== next.enabled ? (next.enabled ? "Turn On Late Check-In Deduction?" : "Turn Off Late Check-In Deduction?") : "Change Late Check-In Rule?"}
          description={`${lateDeductionText(next)} This applies to every faculty and staff member of the college from now on.`}
          onConfirm={save}
          loading={busy}
        />
      </CardContent>
    </Card>
  );
}
