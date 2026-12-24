"use client";

import { groupSubjectRows } from "@/lib/subjects/subjectOrder";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import type { Subject, SubjectSemesterAssignment } from "@/types";
import type { SubjectImpact } from "@/lib/subjects/hodSubjectImpact";

const API = "/api/college/hod/subject-semester";

async function readError(res: Response, fallback: string): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return j?.error ?? fallback;
}

// ── Add: pick from the regulation's master subjects ─────────────────────────────────────────────────────────────
export function AddSubjectsDialog({
  open, onOpenChange, masters, assignedSubjectIds, courseId, departmentId, departmentName, year, semesterLabel, semester,
  regulations, defaultRegulation, onDone,
}: {
  open: boolean; onOpenChange: (o: boolean) => void;
  masters: Subject[]; assignedSubjectIds: Set<string>;
  courseId: string; departmentId: string; departmentName: string; year: number; semester: number; semesterLabel: string;
  regulations: string[]; defaultRegulation: string; onDone: () => void;
}) {
  const [regulation, setRegulation] = useState(defaultRegulation || regulations[0] || "");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  // Mounted only while open (see HOD > Subjects), so every opening starts fresh from the initial state above.
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    return masters
      .filter((s) => s.isActive !== false && (s.regulation ?? "").trim() === regulation && !assignedSubjectIds.has(s.id))
      .filter((s) => !q || `${s.code} ${s.name}`.toLowerCase().includes(q));
  }, [masters, regulation, assignedSubjectIds, search]);

  function toggle(id: string) {
    setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function add() {
    const codes = masters.filter((s) => picked.has(s.id)).map((s) => s.code);
    setBusy(true); setProblems([]);
    try {
      const res = await fetch(API, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "commit", courseId, departmentId, regulation, year, semester, codes }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; plan?: { code: string; status: string; message?: string }[] } | null;
      if (!res.ok) {
        const bad = (data?.plan ?? []).filter((p) => p.message && p.status !== "ASSIGN").map((p) => `${p.code}: ${p.message}`);
        setProblems(bad.length > 0 ? bad : [data?.error ?? "Unable to add the subjects."]);
        return;
      }
      toast({ variant: "success", title: `${codes.length} subject${codes.length === 1 ? "" : "s"} added.` });
      onOpenChange(false);
      onDone();
    } catch {
      setProblems(["Unable to add the subjects. Check your connection and try again."]);
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Add Subjects · {departmentName} · Year {year} · Semester {semesterLabel}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Regulation</Label>
              <Select value={regulation} onValueChange={(v) => { setRegulation(v); setPicked(new Set()); }}>
                <SelectTrigger><SelectValue placeholder="Select regulation" /></SelectTrigger>
                <SelectContent>{regulations.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Search</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Code or name" className="pl-8" />
              </div>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto rounded-md border divide-y">
            {available.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {regulation ? "No more subjects of this regulation to add. Ask Academics to add a subject if it is missing." : "Select a regulation."}
              </p>
            ) : groupSubjectRows(available, (s) => s).map((block) => (
              <div key={block.label}>
                <p className="px-3 pt-4 pb-1 text-sm font-semibold">{block.label}</p>
                {block.rows.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/30">
                  <Checkbox checked={picked.has(s.id)} onCheckedChange={() => toggle(s.id)} />
                  <Badge variant="secondary" className="font-mono text-xs">{s.code}</Badge>
                  <span className="flex-1 text-sm">{s.name}</span>
                  <span className="text-xs text-muted-foreground">{s.lectureHours ?? 0}-{s.tutorialHours ?? 0}-{s.practicalHours ?? 0} · {s.credits ?? 0} cr</span>
                </label>
                ))}
              </div>
            ))}
          </div>
          {problems.length > 0 && (
            <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void add()} disabled={busy || picked.size === 0}>{busy ? "Adding…" : `Add Selected (${picked.size})`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Edit: this department's hours and credits ───────────────────────────────────────────────────────────────────
export function EditHoursDialog({ row, onClose, onDone }: { row: SubjectSemesterAssignment | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ lectureHours: "", tutorialHours: "", practicalHours: "", credits: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (row) setV({ lectureHours: String(row.lectureHours ?? 0), tutorialHours: String(row.tutorialHours ?? 0), practicalHours: String(row.practicalHours ?? 0), credits: String(row.credits ?? 0) });
  }, [row]);

  async function save() {
    if (!row) return;
    setBusy(true);
    try {
      const res = await fetch(API, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, lectureHours: Number(v.lectureHours), tutorialHours: Number(v.tutorialHours), practicalHours: Number(v.practicalHours), credits: Number(v.credits) }),
      });
      if (!res.ok) { toast({ variant: "destructive", title: "Unable to save the changes.", description: await readError(res, "Try again.") }); return; }
      toast({ variant: "success", title: "Subject updated." });
      onClose(); onDone();
    } finally { setBusy(false); }
  }

  const field = (key: keyof typeof v, label: string) => (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input type="number" min={0} value={v[key]} onChange={(e) => setV((p) => ({ ...p, [key]: e.target.value }))} />
    </div>
  );
  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Edit Hours and Credits · {row?.subjectCode}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{row?.subjectName}. This changes only your department&apos;s copy for this semester.</p>
        <div className="grid grid-cols-2 gap-3">
          {field("lectureHours", "Lecture (L)")}{field("tutorialHours", "Tutorial (T)")}{field("practicalHours", "Practical (P)")}{field("credits", "Credits")}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Remove: show everything it touches first ────────────────────────────────────────────────────────────────────
export function RemoveSubjectDialog({ row, onClose, onDone }: { row: SubjectSemesterAssignment | null; onClose: () => void; onDone: () => void }) {
  const [impact, setImpact] = useState<SubjectImpact | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!row) return;
    let cancelled = false;
    setImpact(null); setLoadError(""); setConfirmed(false); setLoading(true);
    const qs = new URLSearchParams({ subjectId: row.subjectId, departmentId: row.departmentId ?? "", semester: String(row.semester) });
    fetch(`${API}/impact?${qs}`)
      .then(async (r) => { if (!r.ok) throw new Error(await readError(r, "Unable to load what this subject affects.")); return (await r.json()) as { impact: SubjectImpact }; })
      .then((d) => { if (!cancelled) setImpact(d.impact); })
      .catch((e: unknown) => { if (!cancelled) setLoadError(e instanceof Error ? e.message : "Unable to load what this subject affects."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [row]);

  async function remove() {
    if (!row) return;
    setBusy(true);
    try {
      const qs = new URLSearchParams({ subjectId: row.subjectId, departmentId: row.departmentId ?? "", semester: String(row.semester), confirm: "1" });
      const res = await fetch(`${API}?${qs}`, { method: "DELETE" });
      if (!res.ok) { toast({ variant: "destructive", title: "Unable to remove the subject.", description: await readError(res, "Try again.") }); return; }
      toast({ variant: "success", title: "Subject removed." });
      onClose(); onDone();
    } finally { setBusy(false); }
  }

  const stat = (label: string, n: number) => (
    <div className="rounded-md border px-3 py-2"><div className="text-lg font-semibold">{n}</div><div className="text-xs text-muted-foreground">{label}</div></div>
  );
  const blocked = (impact?.blockers.length ?? 0) > 0;
  const hasLive = (impact?.totals.assignments ?? 0) > 0;

  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Remove {row?.subjectCode} · {row?.subjectName}</DialogTitle></DialogHeader>
        {loading && <div className="h-24 animate-pulse rounded-md border bg-muted/30" />}
        {loadError && <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{loadError}</p>}
        {impact && (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              Removing takes this subject out of {impact.departmentName}, semester {impact.semester} only. The subject stays in the regulation and in every other department.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {stat("Teaching assignments", impact.totals.assignments)}
              {stat("Timetable periods", impact.totals.timetablePeriods)}
              {stat("Attendance records", impact.totals.attendanceRecords)}
              {stat("Marks sheets", impact.kept.internalMarkSheets)}
            </div>
            {impact.assignments.length > 0 && (
              <div className="overflow-hidden rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr><th className="px-3 py-2">Faculty</th><th className="px-3 py-2">Section</th><th className="px-3 py-2 text-center">Periods</th><th className="px-3 py-2 text-center">Attendance</th><th className="px-3 py-2">Marks</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {impact.assignments.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2">{a.facultyName}</td>
                        <td className="px-3 py-2">{a.sectionName}{a.year ? ` · Year ${a.year}` : ""}</td>
                        <td className="px-3 py-2 text-center">{a.timetablePeriods}</td>
                        <td className="px-3 py-2 text-center">{a.attendanceRecords}</td>
                        <td className="px-3 py-2">{a.hasMarks ? "Entered" : "None"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground space-y-1">
              <div className="font-medium text-foreground">Stays with the subject (not removed)</div>
              <div>Question banks / papers: {impact.kept.questionBanks} · Course outcomes: {impact.kept.outcomes} · Syllabus: {impact.kept.hasSyllabus ? "Yes" : "No"}</div>
              {impact.otherPlacements.length > 0 && (
                <div>Also used in: {impact.otherPlacements.map((p) => `${p.departmentName} (Sem ${p.semester})`).join(", ")}</div>
              )}
            </div>
            {blocked ? (
              <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-destructive" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{impact.blockers[0]}</span>
              </div>
            ) : (
              <label className="flex items-start gap-2">
                <Checkbox checked={confirmed} onCheckedChange={(c) => setConfirmed(c === true)} className="mt-0.5" />
                <span>
                  {hasLive
                    ? `I understand ${impact.totals.assignments} teaching assignment${impact.totals.assignments === 1 ? "" : "s"} and ${impact.totals.timetablePeriods} timetable period${impact.totals.timetablePeriods === 1 ? "" : "s"} will be removed.`
                    : "I understand this subject will be removed from the semester."}
                </span>
              </label>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={() => void remove()} disabled={busy || !impact || blocked || !confirmed}>{busy ? "Removing…" : "Remove Subject"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
