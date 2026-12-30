"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";

// Detain several students of one section: the HOD (or Office / Principal) ticks them by hand - each one's attendance
// till now and the subjects they are short in are shown to help decide; nothing is picked automatically. One reason
// for all. "Check" runs every student through the server rules without saving (dry run); "Detain" saves.

interface SectionOption { id: string; name: string; year: number; department: string; courseName?: string; batch?: string }
interface Cell { held: number; attended: number; percentage: number | null }
interface ReportStudent { studentId: string; rollNumber: string; name: string; bySubject: Record<string, Cell>; overall: Cell }
interface Subject { subjectId: string; subjectName: string; shortCode?: string }
interface CheckRow { studentId: string; ok: boolean; error?: string; details?: { inSectionUntil?: string | null; leftSection?: boolean } }

const REASONS = ["Attendance shortage", "Credits shortage", "College decision"];
const SHORT = 75;
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

export function DetainStudentsDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [sectionId, setSectionId] = useState("");
  const [students, setStudents] = useState<ReportStudent[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reasonKind, setReasonKind] = useState(REASONS[0]);
  const [other, setOther] = useState("");
  const [check, setCheck] = useState<Map<string, CheckRow> | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSectionId(""); setStudents([]); setPicked(new Set()); setCheck(null); setOther(""); setReasonKind(REASONS[0]);
    void (async () => {
      try {
        const r = await fetch("/api/college/sections?light=1");
        const d = await r.json() as { sections?: SectionOption[] };
        setSections((d.sections ?? []).sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name)));
      } catch { toast({ variant: "destructive", title: "Unable to load sections." }); }
    })();
  }, [open]);

  useEffect(() => {
    if (!sectionId) return;
    let cancelled = false;
    setLoading(true); setPicked(new Set()); setCheck(null);
    void (async () => {
      try {
        const r = await fetch(`/api/college/section-attendance-report?sectionId=${encodeURIComponent(sectionId)}&tillNow=true`);
        const d = await r.json() as { students?: ReportStudent[]; subjects?: Subject[]; error?: string };
        if (!r.ok) throw new Error(d.error ?? "Unable to load the section.");
        if (!cancelled) { setStudents(d.students ?? []); setSubjects(d.subjects ?? []); }
      } catch (e) {
        if (!cancelled) toast({ variant: "destructive", title: "Unable to load the section.", description: (e as Error).message });
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [sectionId]);

  const shortIn = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of students) {
      m.set(s.studentId, subjects.filter((sub) => {
        const c = s.bySubject[sub.subjectId];
        return c && c.held > 0 && c.percentage != null && c.percentage < SHORT;
      }).map((sub) => sub.shortCode || sub.subjectName));
    }
    return m;
  }, [students, subjects]);

  const reason = reasonKind === "Other" ? other.trim() : reasonKind;

  function toggle(id: string) {
    setCheck(null);
    setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function run(dryRun: boolean) {
    if (picked.size === 0) { toast({ variant: "destructive", title: "Select at least one student." }); return; }
    if (!reason) { toast({ variant: "destructive", title: "Enter the reason for detaining." }); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/college/students/lifecycle/bulk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DETAIN", reason, dryRun, rows: Array.from(picked).map((studentId) => ({ studentId })) }),
      });
      const d = await res.json() as { error?: string; done?: number; refused?: number; results?: CheckRow[] };
      if (!res.ok) throw new Error(d.error ?? "Unable to detain the students.");
      if (dryRun) { setCheck(new Map((d.results ?? []).map((x) => [x.studentId, x]))); return; }
      const refused = (d.results ?? []).filter((x) => !x.ok);
      toast({ title: `${d.done ?? 0} student${d.done === 1 ? "" : "s"} detained.`, description: refused.length ? `${refused.length} not detained: ${refused[0].error}` : undefined, variant: refused.length ? "destructive" : "success" });
      onDone(); onClose();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to detain the students.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  const okCount = check ? Array.from(check.values()).filter((x) => x.ok).length : 0;
  const firstOk = check ? Array.from(check.values()).find((x) => x.ok)?.details : undefined;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Detain Students</DialogTitle>
          <DialogDescription>
            Pick a section and tick the students to detain. They repeat the year with a junior batch. Each stays in the section until the Class-Work End of this semester, then leaves its class list; their login becomes view only.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="detain-section" className="text-xs font-medium text-muted-foreground">Section</label>
            <select id="detain-section" className={selectClass} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              <option value="">Select a section</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.department} · Year {s.year} · Section {s.name}{s.batch ? ` (${s.batch})` : ""}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="detain-reason" className="text-xs font-medium text-muted-foreground">Reason</label>
            <select id="detain-reason" className={selectClass} value={reasonKind} onChange={(e) => { setReasonKind(e.target.value); setCheck(null); }}>
              {[...REASONS, "Other"].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        </div>
        {reasonKind === "Other" && <Textarea rows={2} placeholder="Reason for detaining" value={other} onChange={(e) => { setOther(e.target.value); setCheck(null); }} />}

        {!sectionId ? null : loading ? <p className="text-sm text-muted-foreground">Loading students and attendance...</p> : students.length === 0 ? (
          <p className="text-sm text-muted-foreground">No students in this section.</p>
        ) : (
          <div className="max-h-[50vh] overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2" />
                  <th className="px-3 py-2 font-medium">Regd. No</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 text-right font-medium">Attendance Till Now</th>
                  <th className="px-3 py-2 font-medium">Below {SHORT}% In</th>
                  {check && <th className="px-3 py-2 font-medium">Check</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {students.map((s) => {
                  const pct = s.overall.percentage;
                  const low = pct != null && pct < SHORT;
                  const c = check?.get(s.studentId);
                  return (
                    <tr key={s.studentId} className={picked.has(s.studentId) ? "bg-primary/5" : undefined}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${s.name}`} checked={picked.has(s.studentId)} onChange={() => toggle(s.studentId)} /></td>
                      <td className="px-3 py-2 tabular-nums">{s.rollNumber || "-"}</td>
                      <td className="px-3 py-2">{s.name}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${low ? "font-medium text-destructive" : ""}`}>
                        {pct == null ? "-" : `${pct}%`}{low ? " (Below 75%)" : ""}
                        <span className="ml-1 text-xs text-muted-foreground">{s.overall.attended}/{s.overall.held}</span>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{(shortIn.get(s.studentId) ?? []).join(", ") || "-"}</td>
                      {check && <td className="px-3 py-2 text-xs">{c ? (c.ok ? <span className="text-emerald-700 dark:text-emerald-400">Ready</span> : <span className="text-destructive">{c.error}</span>) : ""}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {check && (
          <p className="text-sm">
            {okCount} of {check.size} can be detained.{" "}
            {firstOk?.leftSection ? "Class work has ended, so they leave the section at once." : firstOk?.inSectionUntil ? `They stay in the section until ${dmy(firstOk.inSectionUntil)} (Class-Work End).` : firstOk ? "No semester dates are set, so they stay in the section until placed or taken out." : ""}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="outline" onClick={() => void run(true)} disabled={busy || picked.size === 0}>Check {picked.size || ""}</Button>
          <Button onClick={() => void run(false)} loading={busy} disabled={!check || okCount === 0}>Detain {check ? okCount : ""} Student{okCount === 1 ? "" : "s"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
