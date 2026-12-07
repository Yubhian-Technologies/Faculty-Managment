"use client";

import { useMemo, useState } from "react";
import { Sparkles, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { coverOptions, coverWith, periodKey, presets, problems, selectableKeys, suggest, type PlanDay, type Picks } from "@/lib/classAdjustments/bulkPlan";

// HOD > Work Adjustments > "Arrange for a Day or Week": a faculty member's periods over one day, a week or any range,
// each handed to a colleague who teaches that section (who teaches their own subject in it). In force at once. Every
// period is a normal class adjustment (lib/classAdjustments/bulk.ts); a refused period is listed, the rest still go.

interface Faculty { id: string; name: string; department: string }
interface Failure { label: string; reason: string }

const CHUNK_DAYS = 31;
const CHUNK_PERIODS = 60;

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const niceDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const splitKey = (key: string) => { const i = key.indexOf("|"); return { date: key.slice(0, i), slotId: key.slice(i + 1) }; };

async function readError(res: Response, fallback: string): Promise<string> {
  const d = (await res.json().catch(() => ({}))) as { error?: string };
  return d.error ?? fallback;
}

export function HodBulkAdjustDialog({ faculty, onClose, onDone }: { faculty: Faculty[]; onClose: () => void; onDone: () => void }) {
  const today = istToday();
  const [facultyId, setFacultyId] = useState("");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [days, setDays] = useState<PlanDay[] | null>(null);
  const [loading, setLoading] = useState<string>("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Record<string, true>>({});
  const [picks, setPicks] = useState<Picks>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState("");
  const [outcome, setOutcome] = useState<{ created: number; failed: Failure[] } | null>(null);

  const keys = useMemo(() => Object.keys(selected).sort(), [selected]);
  const stops = useMemo(() => (days ? problems(days, keys, picks) : {}), [days, keys, picks]);
  const ready = keys.length > 0 && Object.keys(stops).length === 0;
  const cover = useMemo(() => (days ? coverOptions(days, keys) : []), [days, keys]);
  const name = faculty.find((f) => f.id === facultyId)?.name ?? "";

  async function load(fid: string, f: string, t: string) {
    if (!fid) { setError("Select a faculty member."); return; }
    if (!f || !t || t < f) { setError("The last date can't be before the first date."); return; }
    setError(""); setDays(null); setSelected({}); setPicks({});
    const out: PlanDay[] = [];
    try {
      const parts: [string, string][] = [];
      for (let s = f; s <= t; s = addDays(s, CHUNK_DAYS)) parts.push([s, addDays(s, CHUNK_DAYS - 1) < t ? addDays(s, CHUNK_DAYS - 1) : t]);
      for (let i = 0; i < parts.length; i++) {
        setLoading(parts.length > 1 ? `Loading periods (${i + 1} of ${parts.length})` : "Loading periods");
        const res = await fetch(`/api/college/class-adjustments/options-range?facultyId=${encodeURIComponent(fid)}&from=${parts[i][0]}&to=${parts[i][1]}`);
        if (!res.ok) throw new Error(await readError(res, "Unable to load the periods."));
        out.push(...((await res.json()) as { days: PlanDay[] }).days);
      }
      setDays(out);
    } catch (e) {
      setError((e as Error).message || "Unable to load the periods. Check the connection and try again.");
    } finally {
      setLoading("");
    }
  }

  const toggle = (key: string, on: boolean) => setSelected((s) => { const n = { ...s }; if (on) n[key] = true; else delete n[key]; return n; });
  const toggleDay = (date: string, on: boolean) => setSelected((s) => {
    const n = { ...s };
    for (const k of selectableKeys(days ?? [], date)) { if (on) n[k] = true; else delete n[k]; }
    return n;
  });
  const selectAll = () => setSelected(Object.fromEntries(selectableKeys(days ?? []).map((k) => [k, true as const])));

  async function arrange() {
    if (!days || !ready) return;
    setOutcome(null);
    let created = 0;
    const failed: Failure[] = [];
    let batchId: string | undefined;
    const labelOf = (date: string, slotId: string) => {
      const p = days.find((d) => d.date === date)?.periods.find((x) => x.slotId === slotId);
      return `${niceDate(date)} · Period ${p?.periodNumber ?? ""}${p ? ` · ${p.sectionName}` : ""}`;
    };
    try {
      for (let i = 0; i < keys.length; i += CHUNK_PERIODS) {
        const part = keys.slice(i, i + CHUNK_PERIODS);
        setSaving(keys.length > CHUNK_PERIODS ? `Arranging (${Math.min(i + CHUNK_PERIODS, keys.length)} of ${keys.length})` : "Arranging");
        const items = part.map((k) => ({ ...splitKey(k), toFacultyId: picks[k].toFacultyId, toAssignmentId: picks[k].toAssignmentId }));
        const res = await fetch("/api/college/class-adjustments/bulk", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ facultyId, items, reason, batchId }),
        });
        if (!res.ok) throw new Error(await readError(res, "Unable to arrange the classes."));
        const d = (await res.json()) as { created: unknown[]; failed: { item: { date: string; slotId: string }; reason: string }[]; batchId: string };
        batchId = d.batchId;
        created += d.created.length;
        failed.push(...d.failed.map((f) => ({ label: labelOf(f.item.date, f.item.slotId), reason: f.reason })));
      }
    } catch (e) {
      failed.push({ label: "Remaining periods", reason: (e as Error).message });
    } finally {
      setSaving("");
    }
    if (failed.length === 0) { toast({ title: created === 1 ? "Class arranged." : `${created} classes arranged.` }); onDone(); return; }
    setOutcome({ created, failed });
  }

  const choice = "w-full text-left rounded-lg border px-3 py-2 text-sm";

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) (outcome ? onDone : onClose)(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Arrange Classes for a Day or Week</DialogTitle>
          <DialogDescription>Hand a faculty member&apos;s periods to colleagues who teach the same section. In force at once; everyone involved is told.</DialogDescription>
        </DialogHeader>

        {outcome ? (
          <div className="space-y-3">
            <p className="text-sm">{outcome.created > 0 ? `${outcome.created} ${outcome.created === 1 ? "class" : "classes"} arranged.` : "No class could be arranged."} {outcome.failed.length} could not be arranged:</p>
            <div className="space-y-1.5">
              {outcome.failed.map((f, i) => (
                <div key={i} className={cn(choice, "border-amber-300")}>
                  <span className="font-medium">{f.label}</span>
                  <span className="block text-xs text-muted-foreground">{f.reason}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-1">
                <Label>Faculty</Label>
                <Select value={facultyId} onValueChange={(v) => { setFacultyId(v); setDays(null); setSelected({}); setPicks({}); }}>
                  <SelectTrigger><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                  <SelectContent>{faculty.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bulk-from">From</Label>
                <Input id="bulk-from" type="date" value={from} min={today} onChange={(e) => { if (e.target.value) { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); } }} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bulk-to">To</Label>
                <Input id="bulk-to" type="date" value={to} min={from} onChange={(e) => { if (e.target.value) setTo(e.target.value); }} />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {presets(today).map((p) => (
                <Button key={p.label} type="button" variant="outline" size="sm" disabled={!!loading}
                  onClick={() => { setFrom(p.from); setTo(p.to); void load(facultyId, p.from, p.to); }}>{p.label}</Button>
              ))}
              <Button type="button" size="sm" className="ml-auto" loading={!!loading} disabled={!facultyId} onClick={() => void load(facultyId, from, to)}>Show Periods</Button>
            </div>
            {loading && <p className="text-xs text-muted-foreground">{loading}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}

            {days && (
              <div className="space-y-3">
                {selectableKeys(days).length === 0 ? (
                  <p className="text-sm text-muted-foreground">{name} has no period to adjust in this range.</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2">
                    <Button type="button" variant="outline" size="sm" onClick={selectAll}>Select All</Button>
                    <Button type="button" variant="outline" size="sm" disabled={keys.length === 0} onClick={() => setSelected({})}>Clear</Button>
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <Select value="" onValueChange={(v) => setPicks((p) => coverWith(days, keys, v, p))} disabled={keys.length === 0 || cover.length === 0}>
                        <SelectTrigger className="h-8 w-[15rem]"><Users className="mr-1.5 h-3.5 w-3.5" /><SelectValue placeholder="Cover Selected With..." /></SelectTrigger>
                        <SelectContent>{cover.map((c) => <SelectItem key={c.facultyId} value={c.facultyId}>{c.name} (can take {c.can} of {keys.length})</SelectItem>)}</SelectContent>
                      </Select>
                      <Button type="button" variant="outline" size="sm" disabled={keys.length === 0} onClick={() => setPicks((p) => suggest(days, keys, p))}>
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" />Suggest for the Rest
                      </Button>
                    </div>
                  </div>
                )}

                {days.map((d) => {
                  const dayKeys = selectableKeys(days, d.date);
                  const allOn = dayKeys.length > 0 && dayKeys.every((k) => selected[k]);
                  if (!d.periods.length) {
                    return <p key={d.date} className="px-1 text-xs text-muted-foreground">{niceDate(d.date)} - {d.noClassReason ? `no classes (${d.noClassReason})` : "no periods"}</p>;
                  }
                  return (
                    <div key={d.date} className="rounded-lg border">
                      <label className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2 text-sm font-medium">
                        <Checkbox checked={allOn} disabled={dayKeys.length === 0} onCheckedChange={(v) => toggleDay(d.date, v === true)} />
                        {niceDate(d.date)}
                        <span className="text-xs font-normal text-muted-foreground">{d.periods.length} {d.periods.length === 1 ? "period" : "periods"}</span>
                      </label>
                      <div className="divide-y">
                        {d.periods.map((p) => {
                          const key = periodKey(d.date, p.slotId);
                          const on = !!selected[key];
                          const pick = picks[key];
                          const cand = p.candidates.find((c) => c.facultyId === pick?.toFacultyId);
                          return (
                            <div key={key} className={cn("space-y-1.5 px-3 py-2 text-sm", p.blocked && "opacity-60")}>
                              <label className="flex items-start gap-2">
                                <Checkbox className="mt-0.5" checked={on} disabled={!!p.blocked} onCheckedChange={(v) => toggle(key, v === true)} />
                                <span>
                                  <span className="font-medium">Period {p.periodNumber}</span>
                                  <span className="text-muted-foreground"> · {p.startTime}-{p.endTime} · {p.sectionName} · {p.subjectName}</span>
                                  {p.blocked && <span className="block text-xs text-muted-foreground">{p.blocked}</span>}
                                </span>
                              </label>
                              {on && (
                                <div className="ml-6 grid gap-2 sm:grid-cols-2">
                                  <Select value={pick?.toFacultyId ?? ""} onValueChange={(v) => {
                                    const c = p.candidates.find((x) => x.facultyId === v);
                                    setPicks((s) => ({ ...s, [key]: { toFacultyId: v, toAssignmentId: c?.assignments[0]?.id ?? "" } }));
                                  }}>
                                    <SelectTrigger className="h-8"><SelectValue placeholder={p.candidates.length ? "Select a colleague" : "No colleague teaches this section"} /></SelectTrigger>
                                    <SelectContent>
                                      {p.candidates.map((c) => <SelectItem key={c.facultyId} value={c.facultyId} disabled={!!c.busy}>{c.name}{c.busy ? " - busy" : ""}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                  {cand && cand.assignments.length > 1 && (
                                    <Select value={pick?.toAssignmentId ?? ""} onValueChange={(v) => setPicks((s) => ({ ...s, [key]: { ...s[key], toAssignmentId: v } }))}>
                                      <SelectTrigger className="h-8"><SelectValue placeholder="Subject they will teach" /></SelectTrigger>
                                      <SelectContent>{cand.assignments.map((a) => <SelectItem key={a.id} value={a.id}>{a.subjectName}</SelectItem>)}</SelectContent>
                                    </Select>
                                  )}
                                  {stops[key] && <p className="text-xs text-amber-700 dark:text-amber-400 sm:col-span-2">{stops[key]}</p>}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {keys.length > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="bulk-reason">Reason</Label>
                    <Textarea id="bulk-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} placeholder="Optional" />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {outcome ? "" : keys.length === 0 ? "" : `${keys.length} selected · ${keys.length - Object.keys(stops).length} ready`}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={!!saving} onClick={outcome ? onDone : onClose}>{outcome ? "Done" : "Close"}</Button>
            {!outcome && <Button disabled={!ready} loading={!!saving} onClick={() => void arrange()}>{saving || (keys.length === 1 ? "Arrange 1 Class" : keys.length > 1 ? `Arrange ${keys.length} Classes` : "Arrange")}</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
