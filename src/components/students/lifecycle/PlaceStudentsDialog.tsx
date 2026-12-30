"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { isJuniorBatch } from "@/lib/students/lifecycle";
import type { RegisterRow } from "@/lib/students/lifecycleRegister";

// Place detained students in a junior batch's section of the SAME year (the same rules as the single Place on the
// student's page, re-checked by the server). One section can be given to everyone it suits; each row can differ.

interface SectionOption { id: string; name: string; year: number; department: string; courseId?: string; courseName?: string; batch?: string }

const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
const label = (s: SectionOption) => `${s.department} · Section ${s.name}${s.batch ? ` (${s.batch})` : ""}`;

function suits(r: RegisterRow, s: SectionOption): boolean {
  return s.year === r.year
    && !(s.name === r.section && s.department === r.department)
    && isJuniorBatch(r.batch, s.batch)
    && (!r.courseId || !s.courseId || s.courseId === r.courseId || (!!r.course && s.courseName === r.course));
}

export function PlaceStudentsDialog({ open, students, onClose, onDone }: { open: boolean; students: RegisterRow[]; onClose: () => void; onDone: () => void }) {
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChoice({}); setErrors({});
    void (async () => {
      try {
        const r = await fetch("/api/college/sections?light=1");
        const d = await r.json() as { sections?: SectionOption[] };
        setSections((d.sections ?? []).sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name)));
      } catch { toast({ variant: "destructive", title: "Unable to load sections." }); }
    })();
  }, [open]);

  const options = useMemo(() => new Map(students.map((r) => [r.id, sections.filter((s) => suits(r, s))])), [students, sections]);
  const common = useMemo(() => sections.filter((s) => students.some((r) => suits(r, s))), [sections, students]);
  const ready = students.filter((r) => choice[r.id]);

  function setAll(sectionId: string) {
    const sec = sections.find((s) => s.id === sectionId);
    setChoice((c) => {
      const n = { ...c };
      for (const r of students) if (sec && suits(r, sec)) n[r.id] = sec.id;
      return n;
    });
  }

  async function place() {
    setBusy(true); setErrors({});
    try {
      const res = await fetch("/api/college/students/lifecycle/bulk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "PLACE", rows: ready.map((r) => ({ studentId: r.id, targetSectionId: choice[r.id] })) }),
      });
      const d = await res.json() as { error?: string; done?: number; results?: { studentId: string; ok: boolean; error?: string }[] };
      if (!res.ok) throw new Error(d.error ?? "Unable to place the students.");
      const refused = (d.results ?? []).filter((x) => !x.ok);
      toast({ title: `${d.done ?? 0} student${d.done === 1 ? "" : "s"} placed.`, description: refused.length ? `${refused.length} not placed - see the list.` : undefined, variant: refused.length ? "destructive" : "success" });
      if (refused.length) { setErrors(Object.fromEntries(refused.map((x) => [x.studentId, x.error ?? ""]))); onDone(); return; }
      onDone(); onClose();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to place the students.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Place in Junior Batch</DialogTitle>
          <DialogDescription>
            Each student repeats the same year in a section of a later batch and becomes an ordinary student of it, marked Repeating. Their earlier attendance and marks stay on record.
          </DialogDescription>
        </DialogHeader>
        {common.length > 0 && (
          <div className="space-y-1">
            <label htmlFor="place-all" className="text-xs font-medium text-muted-foreground">Same Section for Everyone It Suits</label>
            <select id="place-all" className={selectClass} defaultValue="" onChange={(e) => setAll(e.target.value)}>
              <option value="">Select a section</option>
              {common.map((s) => <option key={s.id} value={s.id}>{label(s)} · Year {s.year}</option>)}
            </select>
          </div>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Regd. No</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Year · Batch</th><th className="px-3 py-2 font-medium">Repeat In</th></tr>
            </thead>
            <tbody className="divide-y">
              {students.map((r) => {
                const opts = options.get(r.id) ?? [];
                return (
                  <tr key={r.id}>
                    <td className="px-3 py-2 tabular-nums">{r.rollNumber || "-"}</td>
                    <td className="px-3 py-2">{r.name}</td>
                    <td className="px-3 py-2 text-muted-foreground">Year {r.year}{r.batch ? ` · ${r.batch}` : ""}</td>
                    <td className="px-3 py-2">
                      {opts.length === 0 ? <span className="text-xs text-muted-foreground">No junior-batch section for Year {r.year} yet</span> : (
                        <select aria-label={`Section for ${r.name}`} className={selectClass} value={choice[r.id] ?? ""} onChange={(e) => setChoice((c) => ({ ...c, [r.id]: e.target.value }))}>
                          <option value="">Select a section</option>
                          {opts.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
                        </select>
                      )}
                      {errors[r.id] && <p className="mt-1 text-xs text-destructive">{errors[r.id]}</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void place()} loading={busy} disabled={ready.length === 0}>Place {ready.length || ""} Student{ready.length === 1 ? "" : "s"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
