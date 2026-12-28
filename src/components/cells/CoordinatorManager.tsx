"use client";

import { useEffect, useState } from "react";
import { Trash2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import type { CellView } from "@/lib/cells/service";
import { addCoordinator, departmentFaculty, removeCoordinator } from "./api";

// The Faculty Head's coordinators: for each department, one or several faculty who raise that department's events.

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function CoordinatorManager({ cell, departments, open, onOpenChange, onChanged }: { cell: CellView; departments: string[]; open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const [department, setDepartment] = useState("");
  const [faculty, setFaculty] = useState<{ id: string; uid: string; name: string }[]>([]);
  const [facultyId, setFacultyId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!department) return;
    let live = true;
    departmentFaculty(cell.id, department).then((f) => { if (live) setFaculty(f); }).catch((err) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the faculty." }));
    return () => { live = false; };
  }, [cell.id, department]);

  async function run(job: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await job(); toast({ variant: "success", title: done }); onChanged(); setFacultyId(""); }
    catch (err) { toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the coordinators." }); }
    finally { setBusy(false); }
  }

  const byDepartment = new Map<string, typeof cell.coordinators>();
  for (const c of cell.coordinators) byDepartment.set(c.department, [...(byDepartment.get(c.department) ?? []), c]);
  const taken = new Set(cell.coordinators.map((c) => c.facultyId));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Coordinators of {cell.shortName}</DialogTitle>
          <DialogDescription>A department can have one or several coordinators. They raise that department&apos;s events; you approve them, then the HOD.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 items-end gap-3 rounded-xl border bg-muted/20 p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Department</Label>
            <select className={selectClass} value={department} onChange={(e) => { setDepartment(e.target.value); setFaculty([]); setFacultyId(""); }} aria-label="Department"><option value="">Choose a department</option>{departments.map((d) => <option key={d} value={d}>{d}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Faculty Member</Label>
            <select className={selectClass} value={facultyId} onChange={(e) => setFacultyId(e.target.value)} disabled={!department} aria-label="Faculty member"><option value="">Choose a faculty member</option>{faculty.filter((f) => !taken.has(f.id)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
          <Button disabled={!facultyId} loading={busy} onClick={() => void run(() => addCoordinator(cell.id, facultyId), "Coordinator added.")}><UserPlus className="mr-1 h-4 w-4" />Add</Button>
        </div>

        {byDepartment.size === 0 ? <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">No coordinators yet. Add one for each department that will run events.</p> : (
          <div className="space-y-3">
            {[...byDepartment.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dept, rows]) => (
              <div key={dept} className="rounded-xl border p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{dept}</p>
                <ul className="space-y-1">
                  {rows.map((c) => (
                    <li key={c.id} className="flex items-center justify-between rounded-md bg-muted/30 px-3 py-1.5 text-sm">
                      <span>{c.name}</span>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-destructive" aria-label={`Remove ${c.name}`} disabled={busy} onClick={() => void run(() => removeCoordinator(cell.id, c.facultyId), "Coordinator removed.")}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
