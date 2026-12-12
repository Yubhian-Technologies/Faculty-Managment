"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { HeartHandshake, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import type { Precheck } from "@/lib/counselling/rules";
import type { PeriodsView } from "@/lib/counselling/server";

const URL_ = "/api/college/counselling/periods";

async function call<T>(init?: RequestInit, query = ""): Promise<T> {
  const res = await fetch(`${URL_}${query}`, init);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(json.error ?? "Unable to complete the request."), { body: json });
  return json;
}
const send = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Timetable editor > Counselling Periods. A Counselling period is one period of the section in which each counsellor
// takes attendance of THEIR OWN students. Only shown where the college has Counselling periods switched on.
export function CounsellingPeriodsButton({ sectionId, days, periods, onChanged }: {
  sectionId: string; days: DayOfWeek[]; periods: number[]; onChanged: () => void;
}) {
  const [view, setView] = useState<PeriodsView | null>(null);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [period, setPeriod] = useState("");
  const [check, setCheck] = useState<Precheck | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [convert, setConvert] = useState<{ cells: number; removedSlots: number; retiredAssignments: number } | null>(null);
  const [convertPartial, setConvertPartial] = useState<string | null>(null);
  const [convertConfirmed, setConvertConfirmed] = useState(false);
  const [convertError, setConvertError] = useState("");

  const load = useCallback(async () => {
    try { setView((await call<{ view: PeriodsView | null }>(undefined, `?sectionId=${encodeURIComponent(sectionId)}`)).view); }
    catch { setView(null); }
  }, [sectionId]);
  useEffect(() => { void load(); }, [load]);

  // Every change of the pick is re-checked on the server (nothing is saved by a check).
  useEffect(() => {
    setConfirmed(false);
    if (!day || !period) { setCheck(null); return; }
    let live = true;
    call<{ check: Precheck | null }>(send("POST", { sectionId, day, periodNumber: Number(period), dryRun: true }))
      .then((r) => { if (live) setCheck(r.check); })
      .catch(() => { if (live) setCheck(null); });
    return () => { live = false; };
  }, [sectionId, day, period]);

  if (!view?.enabled) return null;

  const fail = (err: unknown) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to complete the request." });
  async function add() {
    setBusy(true);
    try {
      await call(send("POST", { sectionId, day, periodNumber: Number(period), confirmPartial: confirmed }));
      toast({ variant: "success", title: "Counselling period added." });
      setDay(""); setPeriod(""); setCheck(null);
      await load(); onChanged();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(d: string, p: number) {
    setBusy(true);
    try { await call(send("DELETE", { sectionId, day: d, periodNumber: p })); toast({ title: "Counselling period removed." }); await load(); onChanged(); }
    catch (err) { fail(err); } finally { setBusy(false); }
  }
  // Counselling set up the old way (an ordinary subject): preview, confirm if some students have no counsellor, convert.
  async function previewConvert() {
    setBusy(true); setConvertError(""); setConvertPartial(null); setConvertConfirmed(false);
    try {
      setConvert(await call(send("POST", { sectionId, action: "convert", dryRun: true, confirmPartial: true })));
      const full = await call(send("POST", { sectionId, action: "convert", dryRun: true })).catch((e: { body?: { code?: string; error?: string } }) => e);
      if (full instanceof Error && (full as { body?: { code?: string } }).body?.code === "PARTIAL") setConvertPartial(full.message);
    } catch (err) { setConvert(null); setConvertError(err instanceof Error ? err.message : "Unable to complete the request."); }
    finally { setBusy(false); }
  }
  async function doConvert() {
    setBusy(true);
    try {
      await call(send("POST", { sectionId, action: "convert", confirmPartial: convertConfirmed }));
      toast({ variant: "success", title: "Counselling periods created from the old Counselling periods." });
      setConvert(null); await load(); onChanged();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function refresh() {
    setBusy(true);
    try { await call(send("PATCH", { sectionId })); toast({ title: "Counselling periods updated." }); await load(); onChanged(); }
    catch (err) { fail(err); } finally { setBusy(false); }
  }

  const partial = check?.ok && check.unassigned > 0;
  const canAdd = !!check?.ok && (!partial || confirmed);

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setOpen(true); void load(); }}>
        <HeartHandshake className="h-4 w-4 mr-1.5" />Counselling{view.cells.length ? ` (${view.cells.length})` : ""}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Counselling Periods</DialogTitle>
            <DialogDescription>
              In a Counselling period each counsellor takes attendance of their own students of this section. It needs the Counselling subject on this semester
              {view.subject ? ` (${view.subject.name})` : " - not assigned yet"} and counsellors assigned to the students.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-md border p-3 text-sm space-y-1">
            <p><strong>{view.counsellors.length}</strong> counsellor{view.counsellors.length === 1 ? "" : "s"} for <strong>{view.students}</strong> student{view.students === 1 ? "" : "s"}.</p>
            {view.unassigned.length > 0 && (
              <p className="text-amber-700">
                {view.unassigned.length} student{view.unassigned.length === 1 ? " has" : "s have"} no counsellor: {view.unassigned.slice(0, 5).map((s) => s.name).join(", ")}{view.unassigned.length > 5 ? " ..." : ""}.{" "}
                <Link href="/hod/counselling" className="underline">Assign counsellors</Link>
              </p>
            )}
          </div>

          {view.oldPeriods.length > 0 && (
            <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
              <p>
                Counselling is on this timetable as an ordinary subject ({view.oldPeriods.map((p) => `${DAY_LABELS[p.day as DayOfWeek] ?? p.day} P${p.periodNumber}`).join(", ")}{view.oldPeriods[0]?.teacher ? `, ${view.oldPeriods[0].teacher}` : ""}).
                Convert it to Counselling periods: each counsellor then takes attendance of their own students, using the counsellors already assigned.
              </p>
              {!convert && !convertError && <Button size="sm" variant="outline" disabled={busy} onClick={() => void previewConvert()}>Convert to Counselling Periods</Button>}
              {convertError && <p className="rounded-md bg-red-50 p-2 text-red-700">{convertError}</p>}
              {convert && (
                <div className="space-y-2">
                  <p>This will create {convert.cells} Counselling period{convert.cells === 1 ? "" : "s"}, remove {convert.removedSlots} old timetable period{convert.removedSlots === 1 ? "" : "s"} and retire the old Counselling teaching assignment{convert.retiredAssignments === 1 ? "" : "s"}. Attendance already taken is kept.</p>
                  {convertPartial && (
                    <label className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-amber-900">
                      <input type="checkbox" className="mt-0.5" checked={convertConfirmed} onChange={(e) => setConvertConfirmed(e.target.checked)} />
                      <span>{convertPartial} Convert anyway.</span>
                    </label>
                  )}
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy || (!!convertPartial && !convertConfirmed)} onClick={() => void doConvert()}>Convert</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConvert(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label>Counselling periods of this section</Label>
            {view.cells.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
              <ul className="divide-y rounded-md border text-sm">
                {view.cells.map((c) => (
                  <li key={`${c.day}${c.periodNumber}`} className="flex items-center justify-between px-3 py-2">
                    <span>{DAY_LABELS[c.day as DayOfWeek] ?? c.day}, Period {c.periodNumber}</span>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(c.day, c.periodNumber)} aria-label="Remove this Counselling period"><Trash2 className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-3 border-t pt-3">
            <Label>Add a Counselling period</Label>
            <div className="flex flex-wrap gap-2">
              <Select value={day} onValueChange={setDay}>
                <SelectTrigger className="w-40"><SelectValue placeholder="Day" /></SelectTrigger>
                <SelectContent>{days.map((d) => <SelectItem key={d} value={d}>{DAY_LABELS[d]}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger className="w-40"><SelectValue placeholder="Period" /></SelectTrigger>
                <SelectContent>{periods.map((p) => <SelectItem key={p} value={String(p)}>{`Period ${p}`}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {check && !check.ok && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{check.message}</p>}
            {partial && (
              <label className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>{check.unassigned} of {check.students} students have no counsellor yet and will have no Counselling attendance until one is assigned. Add the period anyway.</span>
              </label>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <Button size="sm" variant="ghost" disabled={busy || view.cells.length === 0} onClick={() => void refresh()} title="Bring every counsellor's slots in line with the students' counsellors now">Refresh Counsellors</Button>
              <Button size="sm" onClick={() => void add()} disabled={busy || !canAdd}>{busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}Add Counselling Period</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
