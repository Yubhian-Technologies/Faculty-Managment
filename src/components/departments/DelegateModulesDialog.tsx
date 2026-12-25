"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import type { OfficeModuleGroup } from "@/lib/departments/officeAccess";

// One Department Office delegate's own modules: the HOD ticks what this person looks after, so the office work
// is divided between the delegates. Saving with every module ticked stores the full list; "Follow the
// department's list" takes the personal list away.
export function DelegateModulesDialog({
  open, onOpenChange, uid, name, catalog, current, departmentHrefs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  uid: string;
  name: string;
  catalog: OfficeModuleGroup[];
  /** This person's own list; null = follows the department's list. */
  current: string[] | null;
  /** The department's default list; null = every module. */
  departmentHrefs: string[] | null;
}) {
  const qc = useQueryClient();
  const all = catalog.flatMap((g) => g.items.map((i) => i.href));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(current ?? departmentHrefs ?? all));
  const [saving, setSaving] = useState(false);

  const toggle = (hrefs: string[], on: boolean) => {
    const next = new Set(selected);
    hrefs.forEach((h) => (on ? next.add(h) : next.delete(h)));
    setSelected(next);
  };

  async function save(hrefs: string[] | null) {
    setSaving(true);
    try {
      const res = await fetch("/api/college/department-office/access", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, hrefs }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to save the modules.");
      await qc.invalidateQueries({ queryKey: ["hod-department-office-access"] });
      toast({ variant: "success", title: `Modules saved for ${name}`, description: "Applies the next time they open or refresh the app." });
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save the modules." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modules for {name}</DialogTitle>
          <DialogDescription>
            Tick the modules this person looks after. Their dashboard, profile, leave and attendance are always available.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {catalog.map((g) => {
            const hrefs = g.items.map((i) => i.href);
            const allOn = hrefs.every((h) => selected.has(h));
            return (
              <div key={g.name} className="space-y-2">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <Checkbox checked={allOn} onCheckedChange={(c) => toggle(hrefs, c === true)} aria-label={`All of ${g.name}`} />
                  {g.name}
                </label>
                <div className="grid gap-2 pl-6 sm:grid-cols-2">
                  {g.items.map((i) => (
                    <label key={i.href} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={selected.has(i.href)} onCheckedChange={(c) => toggle([i.href], c === true)} aria-label={i.label} />
                      {i.label}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">{selected.size} of {all.length} modules allowed</p>
        </div>
        <DialogFooter className="gap-2">
          {current !== null && (
            <Button type="button" variant="outline" disabled={saving} onClick={() => void save(null)}>
              Follow the Department&apos;s List
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" loading={saving} onClick={() => void save(Array.from(selected))}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
