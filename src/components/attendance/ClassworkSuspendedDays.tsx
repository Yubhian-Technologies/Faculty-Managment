"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { PrincipalHolidaysTabs } from "@/components/holidays/PrincipalHolidaysTabs";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { SUSPENDED_MODE_LABELS, type SuspendedDay, type SuspendedMode } from "@/lib/attendance/suspendedDay";
import { countModes, groupByDepartment, groupModeOf, setModes, type Picks } from "@/lib/attendance/suspendedSelection";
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

const CHOICES: { mode: SuspendedMode | null; label: string; on: string }[] = [
  { mode: "MUST", label: SUSPENDED_MODE_LABELS.MUST, on: "bg-primary text-primary-foreground" },
  { mode: "MAY", label: SUSPENDED_MODE_LABELS.MAY, on: "bg-primary/10 text-primary" },
  { mode: null, label: "Not Selected", on: "bg-muted text-foreground" },
];

/** The same three choices for a person, a department or everyone. Nothing is pressed when a group is mixed. */
function ModePicker({ value, onChange, label }: { value: SuspendedMode | "MIXED" | null; onChange: (mode: SuspendedMode | null) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 gap-1 rounded-md border bg-background p-1">
      {CHOICES.map((c) => (
        <button
          key={c.label}
          type="button"
          aria-pressed={value === c.mode}
          onClick={() => onChange(c.mode)}
          className={cn("min-h-8 rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors", value === c.mode ? c.on : "text-muted-foreground hover:bg-muted")}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function ClassworkSuspendedDays() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["classwork-suspended"], queryFn: () => call(URL) as unknown as Promise<Data> });
  const data = q.data;

  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [people, setPeople] = useState<Picks>({});
  const [version, setVersion] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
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
    setExpanded(new Set());
  }

  const term = search.trim().toLowerCase();
  const all = data?.people ?? [];
  const shown = all.filter((p) =>
    (kind === ALL || p.kind === kind)
    && (!term || `${p.name} ${p.employeeId} ${p.department}`.toLowerCase().includes(term)));
  const shownUids = shown.map((p) => p.uid);
  const filtered = shown.length !== all.length;
  const total = countModes(people, all.map((p) => p.uid));
  const past = !!date && !!data && date < data.today;

  const apply = (uids: string[], mode: SuspendedMode | null) => setPeople((prev) => setModes(prev, uids, mode));
  const toggle = (department: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(department)) next.delete(department); else next.add(department);
    return next;
  });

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
    <div className="space-y-6">
      <PrincipalHolidaysTabs active="classwork" />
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
              <CardHeader><CardTitle className="text-base">Who Comes</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, Employee ID or department" aria-label="Search" />
                  </div>
                  <Select value={kind} onValueChange={setKind}>
                    <SelectTrigger className="sm:w-64" aria-label="Staff type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Faculty and Supporting Staff</SelectItem>
                      <SelectItem value="FACULTY">Faculty</SelectItem>
                      <SelectItem value="SUPPORTING">Supporting Staff</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/50 p-3">
                  <div>
                    <p className="text-sm font-semibold">{filtered ? "Everyone Shown" : "Everyone"}</p>
                    <p className="text-xs text-muted-foreground">{shown.length} of {all.length} people</p>
                  </div>
                  <ModePicker label="Everyone" value={groupModeOf(people, shownUids)} onChange={(mode) => apply(shownUids, mode)} />
                </div>

                <ul className="divide-y rounded-lg border">
                  {groupByDepartment(shown).map((group) => {
                    const uids = group.people.map((p) => p.uid);
                    const counts = countModes(people, uids);
                    const isOpen = !!term || expanded.has(group.department);
                    const Chevron = isOpen ? ChevronDown : ChevronRight;
                    return (
                      <li key={group.department}>
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                          <button type="button" aria-expanded={isOpen} onClick={() => toggle(group.department)} className="flex min-w-0 flex-1 basis-56 items-center gap-2 text-left">
                            <Chevron className="h-4 w-4 shrink-0 text-muted-foreground" />
                            <span className="min-w-0">
                              <span className="block text-sm font-medium">{group.department}</span>
                              <span className="block text-xs text-muted-foreground">
                                {uids.length} {uids.length === 1 ? "person" : "people"} · {counts.must} Must Come · {counts.may} May Come
                              </span>
                            </span>
                          </button>
                          <ModePicker label={group.department} value={groupModeOf(people, uids)} onChange={(mode) => apply(uids, mode)} />
                        </div>
                        {isOpen && (
                          <ul className="divide-y border-t bg-muted/30">
                            {group.people.map((p) => (
                              <li key={p.uid} className="flex flex-wrap items-center justify-between gap-2 py-2 pl-9 pr-3">
                                <span className="min-w-0 flex-1 basis-56">
                                  <span className="block text-sm">{p.name}</span>
                                  <span className="block text-xs text-muted-foreground">{[p.employeeId, p.kind === "FACULTY" ? "Faculty" : "Supporting Staff"].filter(Boolean).join(" · ")}</span>
                                </span>
                                <ModePicker label={p.name} value={people[p.uid] ?? null} onChange={(mode) => apply([p.uid], mode)} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                  {shown.length === 0 && <li className="p-4 text-sm text-muted-foreground">No one matches these filters.</li>}
                </ul>

                <div className="sticky bottom-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 md:bottom-4">
                  <p className="text-sm">
                    <span className="font-semibold">{total.must}</span> Must Come · <span className="font-semibold">{total.may}</span> May Come · <span className="font-semibold">{total.none}</span> Not Selected
                  </p>
                  <Button onClick={() => void save()} loading={saving} disabled={reason.trim().length < 3 || total.must + total.may === 0}>Save Day</Button>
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
