"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/shared/PageHeader";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";
import { subjectShortLabel, type ElectiveEnrollment } from "@/components/openElectives/OpenElectiveAssignedTiles";
import { inSection, sectionOptions } from "@/lib/openElectives/sectionFilter";
import { batchChoices } from "@/lib/openElectives/batchNames";
import { semLabel } from "@/lib/academic/format";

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
    const rows = [...inSection(enrollments, sectionValue)].filter((e) => !batchValue || (batchValue === "-" ? !e.electiveBatch : e.electiveBatch === batchValue)).sort((a, b) => (a.rollNumber || "").localeCompare(b.rollNumber || ""));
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
      setMadeBatches(j.names ?? []); setNewBatch("");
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
        <CardContent className="space-y-2 p-4">
          <p className="text-sm font-medium">Batches</p>
          <p className="text-xs text-muted-foreground">
            When too many students pick this subject for one faculty, make batches here (for example B1, B2), then tick students below and move them into a batch.
            Each batch is given its own faculty on Teaching Assignments, and the timetable still shows every class section by section.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-9 w-40" placeholder="New batch name" maxLength={20} value={newBatch} onChange={(e) => setNewBatch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void makeBatch(); }} />
            <Button disabled={busy || !newBatch.trim()} onClick={() => void makeBatch()}>Add Batch</Button>
          </div>
          {batchNames.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {batchNames.map((b) => (
                <span key={b} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs">
                  <button type="button" className="font-medium hover:underline" onClick={() => { setBatchPick(b); setPicked(new Set()); }}>{b}</button>
                  <span className="text-muted-foreground">{batchCounts.get(b) ?? 0} student{(batchCounts.get(b) ?? 0) === 1 ? "" : "s"}</span>
                  <button type="button" aria-label={`Delete batch ${b}`} title="Delete batch" className="text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => void deleteBatch(b)}>x</button>
                </span>
              ))}
              {batchCounts.get("") ? <span className="inline-flex items-center rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground">No batch {batchCounts.get("")} students</span> : null}
            </div>
          ) : <p className="text-xs text-muted-foreground">No batches yet.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={sectionValue} onChange={(e) => { setSectionPick(e.target.value); setPicked(new Set()); }}>
              <option value="">All sections</option>
              {sections.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={batchValue} onChange={(e) => { setBatchPick(e.target.value); setPicked(new Set()); }}>
              <option value="">All batches</option>
              {batchNames.map((b) => <option key={b} value={b}>{b}</option>)}
              {batchCounts.get("") ? <option value="-">No batch</option> : null}
            </select>
            <Input className="h-9 w-56" placeholder="Search name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">Move selected to...</option>
              {others.map((o) => <option key={o.id} value={o.id}>{subjectShortLabel(o)} · {o.name}</option>)}
            </select>
            <Button disabled={busy || !moveTo || picked.size === 0} onClick={() => void post({ subjectId: moveTo, move: true }, "Unable to move the students.", (n) => `${n} student${n === 1 ? "" : "s"} moved.`).then(() => setMoveTo(""))}>Move</Button>
            <Button variant="outline" disabled={busy || picked.size === 0} onClick={() => void post({ subjectId: null }, "Unable to remove the pick.", (n) => `${n} student${n === 1 ? "" : "s"} removed.`)}>Remove</Button>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={moveBatch} onChange={(e) => setMoveBatch(e.target.value)}>
              <option value="">Move selected to batch...</option>
              {batchNames.map((b) => <option key={b} value={b}>{b}</option>)}
              <option value="-">No batch (take out of its batch)</option>
            </select>
            <Button variant="outline" disabled={busy || !moveBatch || picked.size === 0} onClick={() => void post({ setBatch: true, electiveBatch: moveBatch === "-" ? "" : moveBatch }, "Unable to move the students into the batch.", (n) => `${n} student${n === 1 ? "" : "s"} moved to ${moveBatch === "-" ? "no batch" : "batch " + moveBatch}.`).then(() => setMoveBatch(""))}>Move to Batch</Button>
            <span className="text-xs text-muted-foreground">{shown.length}{sectionValue || batchValue || search.trim() ? ` of ${enrollments.length}` : ""} enrolled</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="w-8 p-2">
                    <Checkbox
                      checked={shown.length > 0 && shown.every((s) => picked.has(s.studentId))}
                      onCheckedChange={(on) => setPicked(on ? new Set(shown.map((s) => s.studentId)) : new Set())}
                    />
                  </th>
                  <th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Department</th>
                  <th className="p-2">Section</th><th className="p-2">Year</th><th className="p-2">Batch</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.studentId} className="border-b">
                    <td className="p-2">
                      <Checkbox
                        checked={picked.has(s.studentId)}
                        onCheckedChange={(on) => setPicked((prev) => { const n = new Set(prev); if (on) n.add(s.studentId); else n.delete(s.studentId); return n; })}
                      />
                    </td>
                    <td className="p-2">{s.rollNumber || "-"}</td><td className="p-2">{s.studentName}</td>
                    <td className="p-2">{s.department}</td><td className="p-2">{s.section || "-"}</td><td className="p-2">{s.year}</td>
                    <td className="p-2">{s.electiveBatch || "-"}</td>
                  </tr>
                ))}
                {!loading && shown.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-xs text-muted-foreground">No students enrolled in this subject.</td></tr>}
                {loading && <tr><td colSpan={7} className="p-4 text-center text-xs text-muted-foreground">Loading…</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
