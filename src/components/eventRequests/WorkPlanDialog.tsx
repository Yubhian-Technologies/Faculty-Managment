"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PeriodCoverageGrid, type PeriodCoverageEntry } from "@/components/leave/PeriodCoverageGrid";
import { toast } from "@/hooks/useToast";
import type { EventRequest } from "@/lib/eventRequests/types";
import { submitPlan } from "./api";

// The work adjustment plan: the classes the faculty member will miss during the event, each with a colleague who is
// free to cover it. The periods come from the same lookup the leave form uses, so only real timetable periods and
// colleagues who are actually free are offered.

export function WorkPlanDialog({ request, open, onOpenChange, onSaved }: {
  request: EventRequest; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void;
}) {
  const { startDate, endDate, plan } = request.payload;
  const [periods, setPeriods] = useState<PeriodCoverageEntry[] | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [note, setNote] = useState(plan?.note ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // Invoked through an async wrapper so the loader's setState calls aren't reachable synchronously from the effect body.
    void (async () => {
      setPeriods(null);
      try {
        const res = await fetch(`/api/leave/period-coverage?fromDate=${startDate}&toDate=${endDate}`);
        const d = (await res.json()) as { periods?: PeriodCoverageEntry[] };
        if (cancelled) return;
        setPeriods(d.periods ?? []);
        // Start from the plan already sent, so it can be corrected rather than redone.
        setPicks(Object.fromEntries((plan?.entries ?? []).map((e) => [`${e.date}|${e.timetableSlotId}`, e.substituteFacultyId])));
      } catch {
        if (!cancelled) { setPeriods([]); toast({ variant: "destructive", title: "Unable to load your classes" }); }
      }
    })();
    return () => { cancelled = true; };
  }, [open, startDate, endDate, plan]);

  const assigned = Object.values(picks).filter(Boolean).length;

  async function save() {
    setSaving(true);
    try {
      const entries = Object.entries(picks).filter(([, facultyId]) => facultyId).map(([key, substituteFacultyId]) => {
        const [date, timetableSlotId] = key.split("|");
        return { date, timetableSlotId, substituteFacultyId };
      });
      await submitPlan(request.id, { entries, ...(note.trim() ? { note: note.trim() } : {}) });
      toast({ variant: "success", title: "Work adjustment plan saved." });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the plan" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Work Adjustment Plan</DialogTitle>
          <DialogDescription>Choose a colleague for each class you will miss. Each one is told you asked them to cover it.</DialogDescription>
        </DialogHeader>

        {periods === null ? (
          <div className="space-y-2" aria-busy="true">{[1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-muted" />)}</div>
        ) : periods.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no classes on these dates, so no adjustment is needed.</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{assigned} of {periods.length} classes covered.</p>
            <PeriodCoverageGrid periods={periods} layout="list" renderPeriod={(p, key) => (
              <div key={key} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">
                    Period {p.periodNumber} · {p.subjectCode || p.subjectName}
                    {p.sectionName && <span className="font-normal text-muted-foreground"> · {p.sectionName}</span>}
                  </p>
                  {p.startTime && p.endTime && <p className="text-xs text-muted-foreground">{p.startTime} – {p.endTime}</p>}
                </div>
                <div className="w-full shrink-0 sm:w-64">
                  <Select value={picks[key] ?? ""} onValueChange={(v) => setPicks((prev) => ({ ...prev, [key]: v }))} disabled={p.candidates.length === 0}>
                    <SelectTrigger className="w-full"><SelectValue placeholder={p.candidates.length === 0 ? "No one is free" : "Select a colleague"} /></SelectTrigger>
                    <SelectContent>
                      {p.candidates.map((c) => <SelectItem key={c.facultyId} value={c.facultyId}>{c.facultyName}{c.facultyDepartment ? ` · ${c.facultyDepartment}` : ""}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )} />
          </>
        )}

        <div className="space-y-2">
          <Label>Note (optional)</Label>
          <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} loading={saving} disabled={periods === null}>Save Plan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
