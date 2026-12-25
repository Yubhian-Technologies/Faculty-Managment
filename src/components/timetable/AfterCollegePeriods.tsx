"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { MAX_AFTER_PERIODS, type AfterTime } from "@/lib/timetable/afterCollege";

type Row = AfterTime;
type Saved = { periods: AfterTime[]; byYear: Record<string, AfterTime[]> };
const DEFAULT = "default";
const YEAR_NAMES = ["I", "II", "III", "IV"];

// Class Timings > After-College Hours: held after the college day, for Honors / Minors / Special Classes. One list for
// the whole college, and a year of study may have its own. Each is numbered after that course-year's own last period
// (a day of 8 periods: Period 9; a day of 7: Period 8).
export function AfterCollegePeriods() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [scope, setScope] = useState<string>(DEFAULT);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  const show = useCallback((data: Saved, to: string) => {
    setRows((to === DEFAULT ? data.periods : data.byYear[to] ?? data.periods).map((p) => ({ startTime: p.startTime, endTime: p.endTime })));
  }, []);

  useEffect(() => {
    void fetch("/api/college/after-college-periods")
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<Saved>; })
      .then((j) => { setSaved(j); show(j, DEFAULT); })
      .catch(() => toast({ variant: "destructive", title: "Unable to load the after-college hours." }));
  }, [show]);

  if (!saved) return null;
  const hasOwn = scope !== DEFAULT && !!saved.byYear[scope];
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));
  const pick = (to: string) => { setScope(to); show(saved, to); };

  async function save(periods: Row[] | null) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/after-college-periods", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: scope === DEFAULT ? null : Number(scope), periods }),
      });
      const j = (await res.json().catch(() => ({}))) as Partial<Saved> & { error?: string };
      if (!res.ok || !j.periods || !j.byYear) { toast({ variant: "destructive", title: j.error ?? "Unable to save the after-college hours." }); return; }
      const next = { periods: j.periods, byYear: j.byYear };
      setSaved(next);
      show(next, scope);
      toast({ variant: "success", title: periods === null ? "This year now follows the college hours." : "After-college hours saved." });
    } finally { setBusy(false); }
  }

  return (
    <Card><CardContent className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold">After-College Hours</p>
        <p className="text-xs text-muted-foreground">
          For Honors/Minors/Special Classes. Each period is numbered after that year&apos;s last class period, so a year with 8 periods has Period 9 next.
        </p>
      </div>
      <div className="max-w-xs space-y-1">
        <Label htmlFor="after-scope" className="text-xs text-muted-foreground">Applies To</Label>
        <Select value={scope} onValueChange={(v) => { if (!busy) pick(v); }}>
          <SelectTrigger id="after-scope" aria-label="Applies To"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT}>All Years (College Default)</SelectItem>
            {YEAR_NAMES.map((n, i) => <SelectItem key={n} value={String(i + 1)}>{n} Year{saved.byYear[String(i + 1)] ? " (own hours)" : ""}</SelectItem>)}
          </SelectContent>
        </Select>
        {scope !== DEFAULT && !hasOwn && <p className="text-xs text-muted-foreground">This year follows the college default. Changing the times below gives it hours of its own.</p>}
      </div>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-sm">After-College {i + 1}</span>
          <Input type="time" aria-label="Start Time" className="w-32" value={r.startTime} onChange={(e) => set(i, { startTime: e.target.value })} />
          <Input type="time" aria-label="End Time" className="w-32" value={r.endTime} onChange={(e) => set(i, { endTime: e.target.value })} />
          <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, at) => at !== i))}>Remove</Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={rows.length >= MAX_AFTER_PERIODS} onClick={() => setRows([...rows, { startTime: "", endTime: "" }])}>Add Period</Button>
        <Button size="sm" disabled={busy} onClick={() => void save(rows)}>Save</Button>
        {hasOwn && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(null)}>Use College Default</Button>}
      </div>
    </CardContent></Card>
  );
}
