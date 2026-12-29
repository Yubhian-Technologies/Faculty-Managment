"use client";

import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { useEffect, useMemo, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Plus, RotateCcw, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/shared/PageHeader";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";
import { subjectShortLabel, type ElectiveEnrollment } from "@/components/openElectives/OpenElectiveAssignedTiles";
import { inSection, sectionOptions } from "@/lib/openElectives/sectionFilter";
import { batchChoices } from "@/lib/openElectives/batchNames";
import { semLabel } from "@/lib/academic/format";

const ALL = "all";

// The students enrolled in one subject of an elective group: its own page because the list is long. Remove a
// student's pick (they go back to the waiting list on the Electives page) or move them into batches.
export function OpenElectiveSubjectStudents() {
  const { groupId, subjectId } = useParams<{ groupId: string; subjectId: string }>();
  const query = useSearchParams();
  const year = query.get("year") ?? "";
  const semester = query.get("semester") ?? "";
  const pathname = usePathname();
  const router = useRouter();
  // Back goes to the page the HOD came from (the Electives tab or page), not a fixed address.
  const goBack = () => { if (window.history.length > 1) router.back(); else router.push(backHref); };
  const backHref = pathname.startsWith("/panel") ? "/panel/open-electives" : "/hod/open-electives";

  const [subject, setSubject] = useState<Subject | null>(null);
  const [others, setOthers] = useState<Subject[]>([]);
  const [moveTo, setMoveTo] = useState("");
  const [groupName, setGroupName] = useState("");
  const [enrollments, setEnrollments] = useState<ElectiveEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [academicYear, setAcademicYear] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [sectionPick, setSectionPick] = useState(query.get("section") ?? "");
  const [madeBatches, setMadeBatches] = useState<string[]>([]);
  const [newBatch, setNewBatch] = useState("");
  const [addingBatch, setAddingBatch] = useState(false);
  const [moveBatch, setMoveBatch] = useState("");
  const [batchPick, setBatchPick] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [g, e, bn] = await Promise.all([
          fetch("/api/college/open-elective-groups").then((r) => r.json()) as Promise<{ groups?: { id: string; name: string; catalogId: string; regulation: string; subjectIds: string[] }[] }>,
          fetch(`/api/college/open-elective-enrollments?${new URLSearchParams({ groupId, semester, year })}`).then(async (r) => ({ ok: r.ok, body: (await r.json()) as { academicYear?: string; enrollments?: ElectiveEnrollment[]; error?: string } })),
          fetch(`/api/college/open-elective-batch-names?${new URLSearchParams({ groupId, subjectId, semester })}`).then((r) => r.json()).catch(() => ({})) as Promise<{ names?: string[] }>,
        ]);
        if (!live) return;
        const group = (g.groups ?? []).find((x) => x.id === groupId);
        setGroupName(group?.name ?? "");
        if (!e.ok) { toast({ variant: "destructive", title: e.body.error ?? "Unable to load students." }); return; }
        setAcademicYear(e.body.academicYear ?? "");
        setMadeBatches(bn.names ?? []);
        setEnrollments((e.body.enrollments ?? []).filter((x) => x.subjectId === subjectId));
        setPicked(new Set());
        if (group) {
          const s = await fetch(`/api/college/subjects?${new URLSearchParams({ catalogId: group.catalogId, regulation: group.regulation })}`).then((r) => r.json()) as { subjects?: Subject[] };
          if (live) {
            setSubject((s.subjects ?? []).find((x) => x.id === subjectId) ?? null);
            setOthers((s.subjects ?? []).filter((x) => x.id !== subjectId && group.subjectIds.includes(x.id)));
          }
        }
      } catch {
        if (live) toast({ variant: "destructive", title: "Unable to load students." });
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [groupId, subjectId, semester, year, reloadKey]);

  const sections = useMemo(() => sectionOptions(enrollments), [enrollments]);
  const sectionValue = sections.some((o) => o.value === sectionPick) ? sectionPick : "";
  const batchCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of enrollments) { const b = e.electiveBatch || ""; m.set(b, (m.get(b) ?? 0) + 1); }
    return m;
  }, [enrollments]);
  const batchNames = useMemo(() => batchChoices(madeBatches, [...batchCounts.keys()]), [madeBatches, batchCounts]);
  const batchValue = batchPick === "-" || batchNames.includes(batchPick) ? batchPick : "";
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = [...inSection(enrollments, sectionValue)].filter((e) => !batchValue || (batchValue === "-" ? !e.electiveBatch : e.electiveBatch === batchValue)).sort(compareStudentsBySectionThenRoll);
    return q ? rows.filter((s) => `${s.studentName} ${s.rollNumber}`.toLowerCase().includes(q)) : rows;
  }, [enrollments, search, sectionValue, batchValue]);

  async function post(body: Record<string, unknown>, failTitle: string, done: (n: number) => string) {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-enrollments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, semester: Number(semester), studentIds: [...picked], ...body }),
      });
      const j = (await res.json().catch(() => ({}))) as { enrolled?: number; skipped?: { id: string; reason: string }[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? failTitle }); return; }
      const skipped = j.skipped ?? [];
      toast({ variant: skipped.length ? "destructive" : "success", title: `${done(j.enrolled ?? 0)}${skipped.length ? ` ${skipped.length} skipped: ${skipped[0].reason}.` : ""}` });
      setReloadKey((k) => k + 1);
    } finally { setBusy(false); }
  }

  // Makes a batch (a name students can then be moved into) or removes an empty one.
  async function makeBatch() {
    const name = newBatch.trim();
    if (!name) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-batch-names", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, subjectId, semester: Number(semester), name }),
      });
      const j = (await res.json().catch(() => ({}))) as { names?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to add the batch." }); return; }
      setMadeBatches(j.names ?? []); setNewBatch(""); setAddingBatch(false);
      toast({ variant: "success", title: `Batch ${name} added.` });
    } finally { setBusy(false); }
  }
  async function deleteBatch(name: string) {
    const n = batchCounts.get(name) ?? 0;
    if (n > 0 && !window.confirm(`Delete batch ${name}? Its ${n} student${n === 1 ? "" : "s"} stay in this subject and go back to no batch.`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/college/open-elective-batch-names?${new URLSearchParams({ groupId, subjectId, semester, name })}`, { method: "DELETE" });
      const j = (await res.json().catch(() => ({}))) as { names?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to delete the batch." }); return; }
      setMadeBatches(j.names ?? []);
      if (batchPick === name) setBatchPick("");
      setReloadKey((k) => k + 1);
      toast({ variant: "success", title: `Batch ${name} deleted.` });
    } finally { setBusy(false); }
  }

  const title = subject ? `${subjectShortLabel(subject)} · ${subject.name}` : "Elective Subject";

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        description={`${groupName ? `${groupName} · ` : ""}Year ${year}, Semester ${semLabel(Number(semester), Number(year))}${academicYear ? ` · Academic Year ${academicYear}` : ""}`}
      />
      <button type="button" onClick={goBack} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />Back
      </button>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold">Batches</p>
            {addingBatch ? (
              <div className="flex items-center gap-2">
                <Input className="h-11 w-80 text-base" autoFocus aria-label="New batch name" placeholder="New batch name" maxLength={20} value={newBatch} onChange={(e) => setNewBatch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void makeBatch(); if (e.key === "Escape") { setAddingBatch(false); setNewBatch(""); } }} />
                <Button disabled={busy || !newBatch.trim()} onClick={() => void makeBatch()} className="whitespace-nowrap">Add Batch</Button>
                <Button type="button" variant="outline" size="icon" aria-label="Cancel" title="Cancel" onClick={() => { setAddingBatch(false); setNewBatch(""); }}><X className="h-4 w-4" /></Button>
              </div>
            ) : (
              <Button type="button" variant="outline" size="icon" aria-label="Add batch" title="Add batch" onClick={() => setAddingBatch(true)}><Plus className="h-4 w-4" /></Button>
            )}
          </div>
          {batchNames.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {batchNames.map((b) => {
                const n = batchCounts.get(b) ?? 0;
                return (
                  <span key={b} className={`inline-flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-1 text-xs ${batchValue === b ? "border-primary bg-primary/10" : "bg-muted"}`}>
                    <button type="button" className="font-medium hover:underline" title="Show this batch" onClick={() => { setBatchPick(batchValue === b ? "" : b); setPicked(new Set()); }}>{b}</button>
                    <span className="text-muted-foreground">{n} student{n === 1 ? "" : "s"}</span>
                    <button type="button" aria-label={`Delete batch ${b}`} title="Delete batch" className="text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => void deleteBatch(b)}><X className="h-3.5 w-3.5" /></button>
                  </span>
                );
              })}
              {batchCounts.get("") ? (
                <button type="button" className={`inline-flex items-center rounded-md border border-dashed px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted ${batchValue === "-" ? "border-primary text-foreground" : ""}`} onClick={() => { setBatchPick(batchValue === "-" ? "" : "-"); setPicked(new Set()); }}>
                  No batch · {batchCounts.get("")} students
                </button>
              ) : null}
            </div>
          ) : <p className="text-xs text-muted-foreground">No batches.</p>}
        </CardContent>
      </Card>

      <FilterBar
        loading={loading}
        count={`${shown.length}${sectionValue || batchValue || search.trim() ? ` of ${enrollments.length}` : ""} student${shown.length === 1 ? "" : "s"} enrolled in this subject.`}
        actions={(sectionValue || batchValue || search.trim()) ? (
          <Button type="button" variant="outline" onClick={() => { setSectionPick(""); setBatchPick(""); setSearch(""); setPicked(new Set()); }}>
            <RotateCcw className="mr-2 h-4 w-4" />Reset
          </Button>
        ) : undefined}
      >
        <FilterField label="Section" className="sm:w-44">
          <Select value={sectionValue || ALL} onValueChange={(v) => { setSectionPick(v === ALL ? "" : v); setPicked(new Set()); }}>
            <SelectTrigger><SelectValue placeholder="All Sections" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Sections</SelectItem>
              {sections.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Batch" className="sm:w-44">
          <Select value={batchValue || ALL} onValueChange={(v) => { setBatchPick(v === ALL ? "" : v); setPicked(new Set()); }}>
            <SelectTrigger><SelectValue placeholder="All Batches" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Batches</SelectItem>
              {batchNames.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
              {batchCounts.get("") ? <SelectItem value="-">No Batch</SelectItem> : null}
            </SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Search" className="sm:w-auto sm:min-w-56 sm:flex-1">
          <Input aria-label="Search students" placeholder="Name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
      </FilterBar>

      {picked.size > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-md border border-primary/40 bg-primary/5 p-3" role="region" aria-label="Actions for the selected students">
          <p className="pb-2 text-sm font-medium">{picked.size} selected</p>
          <div className="min-w-0 w-full space-y-1 sm:w-64">
            <p className="text-xs font-medium text-muted-foreground">Move To Another Subject</p>
            <div className="flex gap-2">
              <Select value={moveTo} onValueChange={setMoveTo}>
                <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)]">
                  {others.map((o) => <SelectItem key={o.id} value={o.id}>{subjectShortLabel(o)} · {o.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button disabled={busy || !moveTo} onClick={() => void post({ subjectId: moveTo, move: true }, "Unable to move the students.", (n) => `${n} student${n === 1 ? "" : "s"} moved.`).then(() => setMoveTo(""))}>Move</Button>
            </div>
          </div>
          <div className="min-w-0 w-full space-y-1 sm:w-64">
            <p className="text-xs font-medium text-muted-foreground">Move To Batch</p>
            <div className="flex gap-2">
              <Select value={moveBatch} onValueChange={setMoveBatch}>
                <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent>
                  {batchNames.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                  <SelectItem value="-">No Batch</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" disabled={busy || !moveBatch} onClick={() => void post({ setBatch: true, electiveBatch: moveBatch === "-" ? "" : moveBatch }, "Unable to move the students into the batch.", (n) => `${n} student${n === 1 ? "" : "s"} moved to ${moveBatch === "-" ? "no batch" : "batch " + moveBatch}.`).then(() => setMoveBatch(""))}>Apply</Button>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={() => setPicked(new Set())}>Clear Selection</Button>
            <Button variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void post({ subjectId: null }, "Unable to remove the pick.", (n) => `${n} student${n === 1 ? "" : "s"} removed.`)}>Remove From Subject</Button>
          </div>
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="w-10 p-3">
                    <Checkbox
                      aria-label="Select all"
                      checked={shown.length > 0 && shown.every((s) => picked.has(s.studentId))}
                      onCheckedChange={(on) => setPicked(on ? new Set(shown.map((s) => s.studentId)) : new Set())}
                    />
                  </th>
                  <th className="p-3">Regd. No</th><th className="p-3">Name</th><th className="p-3">Department</th>
                  <th className="p-3">Section</th><th className="p-3">Year</th><th className="p-3">Batch</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.studentId} className={`border-b last:border-b-0 ${picked.has(s.studentId) ? "bg-primary/5" : ""}`}>
                    <td className="p-3">
                      <Checkbox
                        aria-label={`Select ${s.studentName}`}
                        checked={picked.has(s.studentId)}
                        onCheckedChange={(on) => setPicked((prev) => { const n = new Set(prev); if (on) n.add(s.studentId); else n.delete(s.studentId); return n; })}
                      />
                    </td>
                    <td className="p-3 font-mono">{s.rollNumber || "-"}</td><td className="p-3">{s.studentName}</td>
                    <td className="p-3">{s.department}</td><td className="p-3">{s.section || "-"}</td><td className="p-3">{s.year}</td>
                    <td className="p-3">{s.electiveBatch || "-"}</td>
                  </tr>
                ))}
                {!loading && shown.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-xs text-muted-foreground">{enrollments.length === 0 ? "No students are enrolled in this subject." : "No students match these filters."}</td></tr>}
                {loading && <tr><td colSpan={7} className="p-6 text-center text-xs text-muted-foreground">Loading students…</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
