"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/useToast";
import { BLOCKER_LABELS, BLOCKER_TYPES, BLOCKERS_OFF, type BlockerType, type CheckOutBlockerSettings } from "@/lib/checkOutBlockers/rules";

// Super Admin > Colleges > <college> > Features > Check-Out Approval Block: faculty cannot check out while requests are
// waiting for their own decision. The college comes from the page - there is no picker here.
export function CheckOutBlockersCard({ collegeId }: { collegeId: string }) {
  const [saved, setSaved] = useState<CheckOutBlockerSettings | null>(null);
  const [draft, setDraft] = useState<CheckOutBlockerSettings>(BLOCKERS_OFF);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/admin/settings/check-out-blockers/${encodeURIComponent(collegeId)}`)
      .then(async (r) => { if (!r.ok) throw new Error(); return (await r.json()) as { settings: CheckOutBlockerSettings }; })
      .then(({ settings }) => { if (live) { setSaved(settings); setDraft(settings); } })
      .catch(() => { if (live) toast({ variant: "destructive", title: "Unable to load the check-out settings." }); });
    return () => { live = false; };
  }, [collegeId]);

  if (!saved) return <div className="h-32 animate-pulse rounded-lg bg-muted" />;

  const changed = JSON.stringify(saved) !== JSON.stringify(draft);
  const toggle = (type: BlockerType, on: boolean) => setDraft({ ...draft, types: BLOCKER_TYPES.filter((t) => (t === type ? on : draft.types.includes(t))) });

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/settings/check-out-blockers/${encodeURIComponent(collegeId)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
      });
      const json = (await res.json().catch(() => ({}))) as { settings?: CheckOutBlockerSettings; error?: string };
      if (!res.ok || !json.settings) { toast({ variant: "destructive", title: json.error ?? "Unable to save the check-out settings." }); return; }
      setSaved(json.settings); setDraft(json.settings);
      toast({ variant: "success", title: "Check-out settings saved. They apply within a minute." });
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Check-Out Approval Block</CardTitle>
        <CardDescription>
          A faculty member cannot check out while requests are waiting at their own approval step. Only the kinds ticked below count.
          When a request goes to both the Principal and the Vice Principal, whichever decides it clears it for both.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <label className="flex items-center justify-between gap-3">
          <span className="font-medium">Block Check-Out On Waiting Requests</span>
          <Switch aria-label="Block Check-Out On Waiting Requests" checked={draft.enabled} onCheckedChange={(on) => setDraft({ ...draft, enabled: on })} />
        </label>
        <div className={`space-y-2 ${draft.enabled ? "" : "opacity-60"}`}>
          {BLOCKER_TYPES.map((t) => (
            <label key={t} className="flex items-start gap-2">
              <Checkbox className="mt-0.5" checked={draft.types.includes(t)} disabled={!draft.enabled} onCheckedChange={(v) => toggle(t, v === true)} />
              <span>
                <span className="font-medium">{BLOCKER_LABELS[t].label}</span>
                <span className="block text-xs text-muted-foreground">{BLOCKER_LABELS[t].hint}</span>
              </span>
            </label>
          ))}
        </div>
        <label className={`flex items-start justify-between gap-3 border-t pt-3 ${draft.enabled ? "" : "opacity-60"}`}>
          <span>
            <span className="font-medium">Allow Check Out Anyway</span>
            <span className="block text-xs text-muted-foreground">The person may leave with requests still waiting by giving a reason. The reason and what was waiting appear in the attendance report. Off = they must decide the requests first.</span>
          </span>
          <Switch aria-label="Allow Check Out Anyway" checked={draft.allowOverride} disabled={!draft.enabled} onCheckedChange={(on) => setDraft({ ...draft, allowOverride: on })} />
        </label>
        <div className="flex justify-end">
          <Button size="sm" disabled={!changed || busy || (draft.enabled && draft.types.length === 0)} loading={busy} onClick={() => void save()}>Save</Button>
        </div>
      </CardContent>
    </Card>
  );
}
