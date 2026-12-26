"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { todayISODate } from "@/lib/leave/dayCounter";

interface Action {
  id: string; stage: "WAITING_APPROVAL" | "TO_APPLY" | "IN_PLACE" | "TO_HAND_BACK";
  label: string; fromFacultyName: string; toFacultyName: string; fromDate: string; toDate: string; opensOn: string;
  conflicts: string[]; periods: string[];
  timetable: { day: string; periodNumber: number; subjectName: string; sectionName: string }[];
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STAGES: Record<Action["stage"], string> = { WAITING_APPROVAL: "Waiting for leave approval", TO_APPLY: "To Apply", IN_PLACE: "Replaced", TO_HAND_BACK: "To Hand Back" };
const byDay = (a: Action["timetable"][number], b: Action["timetable"][number]) =>
  DAYS.indexOf(a.day.slice(0, 3)) - DAYS.indexOf(b.day.slice(0, 3)) || a.periodNumber - b.periodNumber;

/** Long-leave replacements waiting on a Timetable Incharge (or the HOD). Shows nothing when there is none. */
export function ReplacementActions() {
  const { toast } = useToast();
  const [actions, setActions] = useState<Action[]>([]);
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/replacements");
      const d = (await res.json()) as { actions?: Action[] };
      setActions(res.ok ? d.actions ?? [] : []);
    } catch {
      setActions([]);
    }
  }, []);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  async function act(a: Action, action: "APPLY" | "HAND_BACK") {
    setBusy(a.id);
    try {
      const res = await fetch(`/api/leave/replacements/${a.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to update the replacement.");
      toast({ variant: "success", title: action === "APPLY" ? "Replacement applied." : "Subject handed back." });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the replacement." });
    } finally {
      setBusy("");
      await load();
    }
  }

  if (!actions.length) return null;
  const today = todayISODate();

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div>
          <h2 className="font-semibold">Long Leave Replacements</h2>
          <p className="text-sm text-muted-foreground">Where periods clash, move them in the timetable, then apply.</p>
        </div>
        <ul className="divide-y border-t text-sm">
          {actions.map((a) => {
            const early = a.stage === "TO_APPLY" && today < a.opensOn;
            return (
              <li key={a.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">{a.label}</p>
                    <p className="text-xs text-muted-foreground">{a.fromFacultyName} → {a.toFacultyName} · {dmy(a.fromDate)} - {dmy(a.toDate)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{STAGES[a.stage]}</Badge>
                    {(a.stage === "TO_APPLY" || a.stage === "WAITING_APPROVAL") && (
                      <Button size="sm" variant="outline" onClick={() => setShown((v) => (v === a.id ? "" : a.id))} aria-expanded={shown === a.id}>
                        {shown === a.id ? "Hide Timetable" : "View Timetable"}
                      </Button>
                    )}
                    {a.stage === "TO_APPLY" && (
                      <Button size="sm" disabled={early || a.conflicts.length > 0} loading={busy === a.id} onClick={() => void act(a, "APPLY")}>Apply</Button>
                    )}
                    {(a.stage === "TO_HAND_BACK" || a.stage === "IN_PLACE") && (
                      <Button size="sm" variant={a.stage === "IN_PLACE" ? "outline" : "default"} loading={busy === a.id} onClick={() => void act(a, "HAND_BACK")}>
                        {a.stage === "IN_PLACE" ? "Hand Back Early" : "Hand Back"}
                      </Button>
                    )}
                  </div>
                </div>
                {early && <p className="text-xs text-muted-foreground">Can be applied from {dmy(a.opensOn)}.</p>}
                {a.conflicts.length > 0 && (
                  <div className="rounded-md border border-destructive/40 p-2">
                    <p className="text-xs font-medium text-destructive">{a.conflicts.length} clashing period{a.conflicts.length === 1 ? "" : "s"} for {a.toFacultyName}</p>
                    <ul className="mt-1 text-xs text-muted-foreground">{a.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
                  </div>
                )}
                {shown === a.id && (
                  <div className="grid gap-3 rounded-md bg-muted p-3 text-xs sm:grid-cols-2">
                    <div>
                      <p className="font-medium">Periods of this subject</p>
                      <ul>{a.periods.map((p) => <li key={p}>{p}</li>)}</ul>
                      {!a.periods.length && <p className="text-muted-foreground">None on the timetable.</p>}
                    </div>
                    <div>
                      <p className="font-medium">{a.toFacultyName}&rsquo;s timetable</p>
                      <ul>
                        {[...a.timetable].sort(byDay).map((s, i) => <li key={i}>{s.day} period {s.periodNumber} · {s.subjectName}{s.sectionName ? ` (${s.sectionName})` : ""}</li>)}
                      </ul>
                      {!a.timetable.length && <p className="text-muted-foreground">No classes.</p>}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
