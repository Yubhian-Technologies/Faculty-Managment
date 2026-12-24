"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { afterCollegeLabel, AFTER_COLLEGE_FIRST, MAX_AFTER_COLLEGE_PERIODS } from "@/lib/timetable/afterCollegePeriods";

interface Row { startTime: string; endTime: string }
interface Loaded { periods: { period: number; startTime: string; endTime: string }[]; earliestCollegeEnd: string | null; usedPeriods: number[]; canEdit: boolean }

// College Office > Class Timings: the periods after the college day that only Honors and Minor classes use. A regular
// timetable never shows them. The list is in order and the order is the number, so only the last one can be removed.
const to12 = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

export function AfterCollegePeriodsCard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [saved, setSaved] = useState<Row[]>([]);
  const [info, setInfo] = useState<Pick<Loaded, "earliestCollegeEnd" | "usedPeriods" | "canEdit"> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [year, setYear] = useState("1");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/college/settings/after-college-periods?year=${year}`);
      const j = (await res.json()) as Loaded & { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to load the after-college periods." }); return; }
      const next = j.periods.map((p) => ({ startTime: p.startTime, endTime: p.endTime }));
      setRows(next); setSaved(next);
      setInfo({ earliestCollegeEnd: j.earliestCollegeEnd, usedPeriods: j.usedPeriods, canEdit: j.canEdit });
    } catch {
      toast({ variant: "destructive", title: "Unable to load the after-college periods." });
    } finally { setLoading(false); }
  }, [year]);
  useEffect(() => { void load(); }, [load]);

  const yearName = `${["I", "II", "III", "IV"][Number(year) - 1]} Year`;
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);
  const canEdit = info?.canEdit ?? false;
  const isUsed = (i: number) => info?.usedPeriods.includes(AFTER_COLLEGE_FIRST + i) ?? false;

  function update(i: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  }

  function add() {
    const last = rows[rows.length - 1];
    const startTime = last ? last.endTime : info?.earliestCollegeEnd ?? "";
    setRows([...rows, { startTime, endTime: "" }]);
  }

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/after-college-periods", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ year: Number(year), periods: rows }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the periods." }); return; }
      toast({ variant: "success", title: "After-college periods saved." });
      await load();
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold">After-College Periods (Honors / Minor)</p>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Extra periods after the college day, set for each year, up to {MAX_AFTER_COLLEGE_PERIODS} a year. Only Honors and Minor classes use them, and only their students and faculty see them.
            {info?.earliestCollegeEnd ? ` ${yearName} ends at ${to12(info.earliestCollegeEnd)}, so its periods start then or later.` : ` No College End Time is set for ${yearName} yet, so any time is accepted.`}
          </p>
        </div>

        <div className="max-w-[12rem] space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Year</p>
          <Select value={year} onValueChange={(v) => { if (!busy) setYear(v); }}>
            <SelectTrigger aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>
              {["1", "2", "3", "4"].map((y) => <SelectItem key={y} value={y}>{["I", "II", "III", "IV"][Number(y) - 1]} Year</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {loading ? (
          <div className="h-16 animate-pulse rounded-md border bg-muted/30" />
        ) : (
          <div className="space-y-2">
            {rows.length === 0 && <p className="text-xs text-muted-foreground">No after-college periods. Honors and Minor classes use the regular periods only.</p>}
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-end gap-3">
                <p className="w-28 pb-2 text-sm">{afterCollegeLabel(AFTER_COLLEGE_FIRST + i)}</p>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Start</p>
                  <Input type="time" className="w-32" aria-label={`${afterCollegeLabel(AFTER_COLLEGE_FIRST + i)} start`} value={r.startTime} disabled={!canEdit} onChange={(e) => update(i, { startTime: e.target.value })} />
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">End</p>
                  <Input type="time" className="w-32" aria-label={`${afterCollegeLabel(AFTER_COLLEGE_FIRST + i)} end`} value={r.endTime} disabled={!canEdit} onChange={(e) => update(i, { endTime: e.target.value })} />
                </div>
                {isUsed(i) && <p className="pb-2 text-xs text-muted-foreground">Used by Honors / Minor classes. A new time applies to them.</p>}
                {canEdit && i === rows.length - 1 && !isUsed(i) && (
                  <Button type="button" variant="ghost" size="sm" className="mb-0.5" aria-label={`Remove ${afterCollegeLabel(AFTER_COLLEGE_FIRST + i)}`} onClick={() => setRows(rows.slice(0, -1))}>
                    <Trash2 className="mr-1.5 h-4 w-4" />Remove
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {canEdit && !loading && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={busy || rows.length >= MAX_AFTER_COLLEGE_PERIODS} onClick={add}>
              <Plus className="mr-1.5 h-4 w-4" />Add Period
            </Button>
            <Button type="button" disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save Periods"}</Button>
            {dirty && <p className="text-xs text-muted-foreground">Unsaved changes.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
