"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { MAX_UNIT_NAME, cleanUnitName } from "@/lib/attendance/officeUnits";

// Settings > Office Units: the college's own office sections (IQAC, Accounts ...). They show in the Department list when
// non-technical supporting staff are added or edited, beside the academic departments. The built-in units are always there.
const SUGGESTIONS = ["IQAC", "Accounts", "Administration", "Admissions", "Hostel", "Transport", "Stores"];

export function OfficeUnitsCard() {
  const [units, setUnits] = useState<string[]>([]);
  const [builtIn, setBuiltIn] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [meta, setMeta] = useState<{ at: string | null; by: string | null }>({ at: null, by: null });

  useEffect(() => {
    let live = true;
    fetch("/api/college/settings/office-units")
      .then(async (r) => ({ ok: r.ok, j: (await r.json()) as { units?: string[]; builtIn?: string[]; updatedAt?: string | null; updatedByName?: string | null; error?: string } }))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok) { toast({ variant: "destructive", title: j.error ?? "Unable to load the office units" }); return; }
        setUnits(j.units ?? []); setBuiltIn(j.builtIn ?? []); setMeta({ at: j.updatedAt ?? null, by: j.updatedByName ?? null });
      })
      .catch(() => { if (live) toast({ variant: "destructive", title: "Unable to load the office units" }); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  function add(raw: string) {
    const name = cleanUnitName(raw);
    if (!name) return;
    const lower = name.toLowerCase();
    if (builtIn.some((b) => b.toLowerCase() === lower)) { toast({ title: `"${name}" is already a built-in unit.` }); setDraft(""); return; }
    if (units.some((u) => u.toLowerCase() === lower)) { setDraft(""); return; }
    setUnits([...units, name]); setDraft(""); setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/college/settings/office-units", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units }) });
      const j = (await res.json().catch(() => ({}))) as { units?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save" }); return; }
      setUnits(j.units ?? units); setDirty(false);
      toast({ variant: "success", title: "Office units saved" });
    } finally { setSaving(false); }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Office Units</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          Office staff who are not in an academic department (Exam Cell, IQAC, Accounts ...) belong to an office unit. Add your units here;
          they then appear in the <b>Department</b> list when you add or edit a non-technical supporting staff member. Staff in a unit
          check in themselves, and the College Office, Principal and Vice Principal can mark their attendance
          (the Exam Cell, Library and T&amp;P heads also mark their own unit&apos;s staff).
        </p>

        <div className="space-y-2">
          <Label>Built-in units</Label>
          <div className="flex flex-wrap gap-2">
            {builtIn.map((b) => <span key={b} className="rounded-full border bg-muted/40 px-3 py-1 text-sm">{b}</span>)}
          </div>
        </div>

        <div className="space-y-2">
          <Label>Your units</Label>
          {loading ? <div className="h-10 animate-pulse rounded-md bg-muted/40" /> : units.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet. Add IQAC, Accounts or any other office section below.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {units.map((u) => (
                <span key={u} className="inline-flex items-center gap-1.5 rounded-full border bg-primary/5 px-3 py-1 text-sm">
                  {u}
                  <button type="button" aria-label={`Remove ${u}`} className="text-muted-foreground hover:text-destructive" onClick={() => { setUnits(units.filter((x) => x !== u)); setDirty(true); }}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="unit-name">Add a unit</Label>
          <div className="flex gap-2">
            <Input id="unit-name" value={draft} maxLength={MAX_UNIT_NAME} placeholder="e.g. IQAC" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } }} />
            <Button type="button" variant="outline" onClick={() => add(draft)} disabled={!cleanUnitName(draft)}><Plus className="mr-1 h-4 w-4" />Add</Button>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {SUGGESTIONS.filter((s) => !units.some((u) => u.toLowerCase() === s.toLowerCase()) && !builtIn.some((b) => b.toLowerCase() === s.toLowerCase())).map((s) => (
              <button key={s} type="button" className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted" onClick={() => add(s)}>+ {s}</button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button onClick={() => void save()} disabled={!dirty || saving}>{saving ? "Saving…" : "Save"}</Button>
          {meta.at && <p className="text-xs text-muted-foreground">Last changed {new Date(meta.at).toLocaleString("en-IN")}{meta.by ? ` by ${meta.by}` : ""}.</p>}
        </div>
        <p className="text-xs text-muted-foreground">A unit that still has staff can&apos;t be removed - move them to another unit or department first.</p>
      </CardContent>
    </Card>
  );
}
