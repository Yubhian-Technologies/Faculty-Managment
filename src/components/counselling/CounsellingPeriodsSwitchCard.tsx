"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/useToast";

type State = { enabled: boolean; setting: boolean; byEnvironment: boolean; canEdit: boolean };

// Settings: Counselling periods on / off for this college. The College Admin switches it; Principal / VP see it read-only.
export function CounsellingPeriodsSwitchCard() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/college/settings/counselling")
      .then((r) => (r.ok ? (r.json() as Promise<State>) : null))
      .then((d) => { if (d) setState(d); })
      .catch(() => undefined);
  }, []);

  async function change(next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/counselling", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }),
      });
      const d = (await res.json()) as Partial<State> & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the Counselling setting.");
      setState((s) => (s ? { ...s, enabled: !!d.enabled, setting: !!d.setting, byEnvironment: !!d.byEnvironment } : s));
      toast({ title: next ? "Counselling periods turned on." : "Counselling periods turned off." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;
  const locked = state.byEnvironment;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Counselling Periods</CardTitle>
        <CardDescription>
          When on, the HOD or Timetable Incharge can add Counselling periods to a section&apos;s timetable. Each counsellor then takes attendance
          for their own students in that period. Turning it off stops new Counselling periods and the nightly update; periods already in
          timetables and attendance already taken stay as they are.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Switch
          id="counselling-periods-switch"
          checked={state.enabled}
          disabled={!state.canEdit || busy || locked}
          onCheckedChange={(v) => void change(v)}
          aria-label="Counselling periods"
        />
        <label htmlFor="counselling-periods-switch" className="text-sm font-medium">{state.enabled ? "On" : "Off"}</label>
        {locked ? (
          <p className="text-xs text-muted-foreground">Turned on for this college in the server settings, so it cannot be switched off here.</p>
        ) : !state.canEdit ? (
          <p className="text-xs text-muted-foreground">Set by the College Admin.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
