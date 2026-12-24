"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import type { PeriodTiming } from "@/types";

type Row = { period?: number; startTime: string; endTime: string };

// College Timings > After-College Periods: held after the college day, used by Honors and Minor classes only.
export function AfterCollegePeriods() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/college/after-college-periods")
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<{ periods: PeriodTiming[] }>; })
      .then((j) => setRows(j.periods))
      .catch(() => toast({ variant: "destructive", title: "Unable to load the after-college periods." }));
  }, []);

  if (!rows) return null;
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/after-college-periods", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ periods: rows }) });
      const j = (await res.json().catch(() => ({}))) as { periods?: PeriodTiming[]; error?: string };
      if (!res.ok || !j.periods) { toast({ variant: "destructive", title: j.error ?? "Unable to save the after-college periods." }); return; }
      setRows(j.periods);
      toast({ variant: "success", title: "After-college periods saved." });
    } finally { setBusy(false); }
  }

  return (
    <Card><CardContent className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold">After-College Periods</p>
        <p className="text-xs text-muted-foreground">Held after the college day, for Honors and Minor classes. Every branch and year uses the same times.</p>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-sm">{r.period ? `Period ${r.period}` : "New"}</span>
          <Input type="time" aria-label="Start Time" className="w-32" value={r.startTime} onChange={(e) => set(i, { startTime: e.target.value })} />
          <Input type="time" aria-label="End Time" className="w-32" value={r.endTime} onChange={(e) => set(i, { endTime: e.target.value })} />
          <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, at) => at !== i))}>Remove</Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={rows.length >= 4} onClick={() => setRows([...rows, { startTime: "", endTime: "" }])}>Add Period</Button>
        <Button size="sm" disabled={busy} onClick={() => void save()}>Save</Button>
      </div>
    </CardContent></Card>
  );
}
