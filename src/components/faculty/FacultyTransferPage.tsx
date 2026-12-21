"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRightLeft, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { DESIGNATION_LABELS, type Designation } from "@/types";
import type { DepartmentHistoryEntry, TransferBlocker } from "@/lib/faculty/transfer";

interface Person { id: string; name: string; department: string; designation: string; employeeId: string; contact?: string; history: DepartmentHistoryEntry[] }
interface Dept { id: string; name: string }

const designationLabel = (d: string) => DESIGNATION_LABELS[d as Designation] ?? d;
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus:border-primary focus:outline-none";

// College Office / Principal / VP > Faculty > Transfer Faculty (lib/faculty/transfer.ts): moves one faculty member to
// another department from today. Only their link to the department changes - everything already recorded stays.
export function FacultyTransferPage() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [departments, setDepartments] = useState<Dept[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [picked, setPicked] = useState<Person | null>(null);
  const [toId, setToId] = useState("");
  const [todayStr] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const [effectiveDate, setEffectiveDate] = useState(todayStr);
  const [reason, setReason] = useState("");
  const [blockers, setBlockers] = useState<TransferBlocker[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/faculty/transfer", { cache: "no-store" })
      .then(async (res) => {
        const d = (await res.json()) as { faculty?: Person[]; departments?: Dept[]; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load faculty.");
        if (cancelled) return;
        setPeople(d.faculty ?? []); setDepartments(d.departments ?? []);
      })
      .catch((e: unknown) => { if (!cancelled) { setPeople([]); toast({ variant: "destructive", title: (e as Error).message }); } });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const df = deptFilter.trim().toLowerCase();
    const all = (people ?? []).filter((p) => !df || p.department.trim().toLowerCase() === df);
    return q ? all.filter((p) => `${p.name} ${p.employeeId} ${p.department} ${designationLabel(p.designation)} ${p.contact ?? ""}`.toLowerCase().includes(q)) : all;
  }, [people, query, deptFilter]);

  // Re-check what blocks the move whenever the person or the target changes.
  useEffect(() => {
    if (!picked || !toId) return;
    let cancelled = false;
    void fetch("/api/college/faculty/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId: picked.id, toDepartmentId: toId, dryRun: true }) })
      .then(async (res) => { const d = (await res.json()) as { blockers?: TransferBlocker[] }; if (!cancelled) setBlockers(d.blockers ?? []); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [picked, toId]);

  async function transfer() {
    if (!picked || !toId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/college/faculty/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId: picked.id, toDepartmentId: toId, reason, effectiveDate }) });
      const d = (await res.json()) as { error?: string; from?: string; to?: string; effectiveFrom?: string; blockers?: TransferBlocker[] };
      if (!res.ok) { if (d.blockers) setBlockers(d.blockers); throw new Error(d.error ?? "Unable to transfer."); }
      toast({ title: "Faculty transferred.", description: `${picked.name}: ${d.from} to ${d.to} from ${formatDate(d.effectiveFrom ?? "")}.` });
      setPicked(null); setToId(""); setReason(""); setEffectiveDate(todayStr); setQuery(""); setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  const target = departments.find((d) => d.id === toId);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Transfer Faculty"
        description="Move a faculty member to another department from today. Only their link to the department changes: from today the new department manages them. Their attendance, leave and permissions, earlier ones included, show under the new department; nothing is deleted. Timetables, sections and students are not changed."
      />
      <Card>
        <CardContent className="space-y-4 p-6">
          <div className="space-y-1">
            <Label htmlFor="tf-search">Faculty Member</Label>
            {picked ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
                <span><span className="font-medium">{picked.name}</span> <span className="text-muted-foreground">{[picked.employeeId, designationLabel(picked.designation)].filter(Boolean).join(" · ")} · now in {picked.department || "no department"}</span></span>
                <Button variant="outline" size="sm" onClick={() => { setPicked(null); setToId(""); setBlockers([]); }}>Change</Button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <div className="relative max-w-sm flex-1 min-w-[220px]">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input id="tf-search" className="pl-9" placeholder="Search by name, Employee ID, department, designation, mobile or email" value={query} onChange={(e) => setQuery(e.target.value)} disabled={people === null} />
                  </div>
                  <select aria-label="Filter by department" className={`${selectClass} w-auto min-w-[200px]`} value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} disabled={people === null}>
                    <option value="">All departments</option>
                    {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                  </select>
                </div>
                {people !== null && matches.length === 0 && <p className="text-sm text-muted-foreground">No faculty found.</p>}
                {matches.length > 0 && (
                  <ul className="max-h-96 max-w-2xl divide-y overflow-y-auto rounded-md border">
                    {matches.map((p) => (
                      <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted/50" onClick={() => { setPicked(p); setBlockers([]); }}>
                        <span className="font-medium">{p.name}</span> <span className="text-xs text-muted-foreground">{[p.employeeId, designationLabel(p.designation), p.department].filter(Boolean).join(" · ")}</span>
                      </button></li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          {picked && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="tf-to">Move To Department</Label>
                  <select id="tf-to" className={selectClass} value={toId} onChange={(e) => { setToId(e.target.value); setBlockers([]); }}>
                    <option value="">Select department</option>
                    {departments.filter((d) => d.name.trim().toLowerCase() !== picked.department.trim().toLowerCase()).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tf-date">Date of Transfer (W.E.F.)</Label>
                  <Input id="tf-date" type="date" max={todayStr} value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tf-reason">Reason</Label>
                  <Textarea id="tf-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
                </div>
              </div>
              {blockers.length > 0 && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" />This person belongs to the department they are leaving through the posts below. Change them in Role Assignments first, then transfer</p>
                  <ul className="mt-1 list-disc pl-5">{blockers.map((b, i) => <li key={i}>{b.label}{b.detail ? `: ${b.detail}` : ""}</li>)}</ul>
                </div>
              )}
              {picked.history.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">Department history</p>
                  <ul className="mt-1 space-y-0.5">
                    {picked.history.map((h, i) => <li key={i}>{h.department}: {h.from ? formatDate(h.from) : "earlier"} to {h.to ? formatDate(h.to) : "now"}</li>)}
                  </ul>
                </div>
              )}
              <Button disabled={saving || !toId || !reason.trim() || blockers.length > 0} onClick={() => void transfer()}>
                <ArrowRightLeft className="mr-2 h-4 w-4" />{target ? `Transfer To ${target.name}` : "Transfer"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
