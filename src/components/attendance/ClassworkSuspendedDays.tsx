"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { SUSPENDED_MODE_LABELS, type SuspendedDay, type SuspendedMode } from "@/lib/attendance/suspendedDay";
import type { SuspensionPerson, SuspensionSuggestion } from "@/lib/attendance/suspendedDayOptions";

// Principal / VP and College Office > Class Work Suspended: a date with no classes, and who must or may come.

interface Data { today: string; days: SuspendedDay[]; people: SuspensionPerson[]; suggestions: SuspensionSuggestion[] }

const ALL = "__all__";
const URL = "/api/college/classwork-suspended";

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error || "Unable to complete the request. Try again.");
  return json;
}

export function ClassworkSuspendedDays() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["classwork-suspended"], queryFn: () => call(URL) as unknown as Promise<Data> });
  const data = q.data;

  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [people, setPeople] = useState<Record<string, SuspendedMode>>({});
  const [version, setVersion] = useState(0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [department, setDepartment] = useState(ALL);
  const [kind, setKind] = useState(ALL);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  // Picking a date that is already set opens it for editing.
  function open(next: string) {
    const day = data?.days.find((d) => d.date === next);
    setDate(next);
    setReason(day?.reason ?? "");
    setPeople(day?.people ?? {});
    setVersion(day?.version ?? 0);
    setTicked(new Set());
  }

  const departments = [...new Set((data?.people ?? []).map((p) => p.department).filter(Boolean))].sort();
  const term = search.trim().toLowerCase();
  const shown = (data?.people ?? []).filter((p) =>
    (department === ALL || p.department === department)
    && (kind === ALL || p.kind === kind)
    && (!term || `${p.name} ${p.employeeId}`.toLowerCase().includes(term)));
  const tickedShown = shown.filter((p) => ticked.has(p.uid));
  const listed = Object.values(people);
  const past = !!date && !!data && date < data.today;

  function apply(mode: SuspendedMode | null) {
    setPeople((prev) => {
      const next = { ...prev };
      for (const p of tickedShown) {
        if (mode) next[p.uid] = mode; else delete next[p.uid];
      }
      return next;
    });
    setTicked(new Set());
  }

  async function save() {
    setSaving(true);
    try {
      await call(URL, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, reason, people, version }) });
      toast({ variant: "success", title: "Class work suspended day saved." });
      setVersion((v) => v + 1);
      await qc.invalidateQueries({ queryKey: ["classwork-suspended"] });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function remove(target: string) {
    setRemoving(null);
    try {
      await call(`${URL}?date=${target}`, { method: "DELETE" });
      toast({ variant: "success", title: "Day removed." });
      if (target === date) { setDate(""); setReason(""); setPeople({}); setVersion(0); }
      await qc.invalidateQueries({ queryKey: ["classwork-suspended"] });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Class Work Suspended" description="A date with no classes. Choose who must come and who may come; they check in and out at any time." />
      {q.isLoading && <div className="h-40 animate-pulse rounded-lg bg-muted" />}
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {data && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Date</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="suspended-date">Date</Label>
                <Input id="suspended-date" type="date" min={data.today} value={date} onChange={(e) => open(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Pick From Holidays or Academic Calendar</Label>
                <Select value="" onValueChange={(v) => { const s = data.suggestions[Number(v)]; open(s.date); if (!data.days.some((d) => d.date === s.date)) setReason(s.label.slice(0, 120)); }}>
                  <SelectTrigger aria-label="Pick from holidays or academic calendar"><SelectValue placeholder={data.suggestions.length ? "Select" : "Nothing coming up"} /></SelectTrigger>
                  <SelectContent className="max-h-[320px]">
                    {data.suggestions.map((s, i) => (
                      <SelectItem key={`${s.date}-${s.label}`} value={String(i)}>{dmy(s.date)} · {s.label} ({s.source === "HOLIDAY" ? "Holiday" : "Calendar"})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="suspended-reason">Reason</Label>
                <Input id="suspended-reason" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="College Day preparations" />
              </div>
            </CardContent>
          </Card>

          {date && !past && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Faculty and Supporting Staff ({listed.filter((m) => m === "MUST").length} Must Come, {listed.filter((m) => m === "MAY").length} May Come)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or Employee ID" aria-label="Search" />
                  <Select value={department} onValueChange={setDepartment}>
                    <SelectTrigger className="w-auto min-w-[200px]" aria-label="Department"><SelectValue /></SelectTrigger>
                    <SelectContent className="max-h-[320px]">
                      <SelectItem value={ALL}>All Departments</SelectItem>
                      {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={kind} onValueChange={setKind}>
                    <SelectTrigger className="w-auto min-w-[200px]" aria-label="Staff type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Faculty and Supporting Staff</SelectItem>
                      <SelectItem value="FACULTY">Faculty</SelectItem>
                      <SelectItem value="SUPPORTING">Supporting Staff</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                  <Checkbox
                    aria-label={`Select all ${shown.length} shown`}
                    checked={shown.length > 0 && tickedShown.length === shown.length ? true : tickedShown.length > 0 ? "indeterminate" : false}
                    onCheckedChange={(v) => setTicked(new Set(v === true ? shown.map((p) => p.uid) : []))}
                  />
                  <span className="mr-auto text-sm">{tickedShown.length} of {shown.length} ticked</span>
                  <Button size="sm" disabled={!tickedShown.length} onClick={() => apply("MUST")}>Mark Must Come</Button>
                  <Button size="sm" variant="outline" disabled={!tickedShown.length} onClick={() => apply("MAY")}>Mark May Come</Button>
                  <Button size="sm" variant="ghost" disabled={!tickedShown.length} onClick={() => apply(null)}>Remove</Button>
                </div>
                <ul className="max-h-[420px] divide-y overflow-y-auto rounded-lg border text-sm">
                  {shown.map((p) => (
                    <li key={p.uid} className="flex items-center gap-3 px-3 py-2">
                      <Checkbox
                        aria-label={`Select ${p.name}`}
                        checked={ticked.has(p.uid)}
                        onCheckedChange={(v) => setTicked((prev) => { const next = new Set(prev); if (v === true) next.add(p.uid); else next.delete(p.uid); return next; })}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{p.name}</span>
                        <span className="text-muted-foreground"> · {[p.employeeId, p.department, p.kind === "FACULTY" ? "Faculty" : "Supporting Staff"].filter(Boolean).join(" · ")}</span>
                      </span>
                      {people[p.uid] && <Badge variant={people[p.uid] === "MUST" ? "default" : "outline"}>{SUSPENDED_MODE_LABELS[people[p.uid]]}</Badge>}
                    </li>
                  ))}
                  {shown.length === 0 && <li className="px-3 py-4 text-muted-foreground">No one matches these filters.</li>}
                </ul>
                <div className="flex justify-end">
                  <Button onClick={() => void save()} loading={saving} disabled={reason.trim().length < 3 || listed.length === 0}>Save Day</Button>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle className="text-base">Suspended Days</CardTitle></CardHeader>
            <CardContent>
              {data.days.length === 0 ? <p className="text-sm text-muted-foreground">No days yet.</p> : (
                <ul className="divide-y rounded-lg border text-sm">
                  {data.days.map((d) => {
                    const modes = Object.values(d.people ?? {});
                    return (
                      <li key={d.date} className="flex flex-wrap items-center gap-3 px-3 py-2">
                        <span className="font-medium">{dmy(d.date)}</span>
                        <span className="mr-auto text-muted-foreground">{d.reason} · {modes.filter((m) => m === "MUST").length} Must Come, {modes.filter((m) => m === "MAY").length} May Come</span>
                        {d.date >= data.today && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => open(d.date)}>Edit</Button>
                            <Button size="sm" variant="ghost" onClick={() => setRemoving(d.date)}>Remove</Button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title="Remove This Day?"
        description="Classes and the usual attendance rules apply on this date again."
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => { if (removing) void remove(removing); }}
      />
    </div>
  );
}
