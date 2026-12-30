"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Info, Lock, Plus, Search, Trash2, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { MAX_OFFICE_UNITS, MAX_UNIT_NAME, cleanUnitName } from "@/lib/attendance/officeUnits";

// College Office > Office Units: the college's own office sections (IQAC, Accounts ...). They show in the Department list
// when non-technical supporting staff are added or edited, beside the academic departments. The built-in units are always
// there. Adding or deleting a unit saves at once; deleting asks first, and a unit that still has staff can't be deleted
// (the dialog lists who to move - the server refuses it too).
const SUGGESTIONS = ["IQAC", "Accounts", "Administration", "Admissions", "Hostel", "Transport", "Stores"];
const API = "/api/college/settings/office-units";

type Person = { id: string; name: string; employeeId: string; status: string };
type UnitStaff = { count: number; people: Person[] };
type Payload = {
  units?: string[]; builtIn?: string[]; updatedAt?: string | null; updatedByName?: string | null;
  staff?: Record<string, UnitStaff>; error?: string;
};

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const staffLabel = (n: number) => (n === 0 ? "No staff" : n === 1 ? "1 staff member" : `${n} staff members`);
const initials = (name: string) => {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(" ").filter(Boolean);
  if (words.length === 0) return "?";
  return words.length === 1 ? words[0].slice(0, 2).toUpperCase() : (words[0][0] + words[1][0]).toUpperCase();
};

export function OfficeUnitsCard() {
  const [units, setUnits] = useState<string[]>([]);
  const [builtIn, setBuiltIn] = useState<string[]>([]);
  const [staff, setStaff] = useState<Record<string, UnitStaff> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [meta, setMeta] = useState<{ at: string | null; by: string | null }>({ at: null, by: null });
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [viewing, setViewing] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    try {
      const r = await fetch(`${API}?withStaff=1`);
      const j = (await r.json().catch(() => ({}))) as Payload;
      if (!r.ok) { if (!quiet) setLoadError(j.error ?? "Unable to load the office units. Refresh the page to try again."); return; }
      setUnits(j.units ?? []); setBuiltIn(j.builtIn ?? []); setStaff(j.staff ?? null); setLoadError(null);
      setMeta({ at: j.updatedAt ?? null, by: j.updatedByName ?? null });
    } catch {
      if (!quiet) setLoadError("Unable to load the office units. Check the connection and refresh the page.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function saveList(next: string[], success: string): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units: next }) });
      const j = (await res.json().catch(() => ({}))) as Payload;
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the office units." }); await load(true); return false; }
      toast({ variant: "success", title: success });
      await load(true);
      return true;
    } catch {
      toast({ variant: "destructive", title: "Unable to save the office units." });
      return false;
    } finally { setSaving(false); }
  }

  // Problem with a name typed in the Add Unit dialog, shown under the box (null = fine or empty).
  const draftName = cleanUnitName(draft);
  const draftProblem = !draftName ? null
    : builtIn.some((b) => sameName(b, draftName)) ? `${draftName} is already a built-in unit.`
    : units.some((u) => sameName(u, draftName)) ? `${draftName} is already in your units.`
    : null;
  const atLimit = units.length >= MAX_OFFICE_UNITS;

  async function add(raw: string) {
    const name = cleanUnitName(raw);
    if (!name || saving || atLimit) return;
    if (builtIn.some((b) => sameName(b, name)) || units.some((u) => sameName(u, name))) return;
    if (await saveList([...units, name], `${name} added.`)) { setDraft(""); setAddOpen(false); }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const name = pendingDelete;
    if (await saveList(units.filter((u) => u !== name), `${name} deleted.`)) setPendingDelete(null);
  }

  const suggestions = SUGGESTIONS.filter((s) => !units.some((u) => sameName(u, s)) && !builtIn.some((b) => sameName(b, s)));
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? units.filter((u) => u.toLowerCase().includes(q)) : units;
  }, [units, query]);
  const totalStaff = staff ? Object.values(staff).reduce((n, s) => n + s.count, 0) : null;
  const deleting = pendingDelete ? staff?.[pendingDelete] ?? null : null;
  const blocked = !!deleting && deleting.count > 0;
  const viewed = viewing ? staff?.[viewing] ?? null : null;
  const viewingCustom = !!viewing && units.includes(viewing);

  if (loadError) {
    return (
      <Card>
        <CardContent className="p-6"><p className="text-sm text-destructive">{loadError}</p></CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat icon={<Building2 className="size-5" />} label="Your Units" value={loading ? null : String(units.length)} hint={`Up to ${MAX_OFFICE_UNITS}`} />
        <Stat icon={<Lock className="size-5" />} label="Built-in Units" value={loading ? null : String(builtIn.length)} hint="Always there" />
        <Stat icon={<Users className="size-5" />} label="Staff in Office Units" value={loading || totalStaff === null ? null : String(totalStaff)} hint="All units" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Your units */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <CardTitle>Your Units</CardTitle>
              <CardDescription>
                {meta.at ? `Last changed ${formatDateTime(new Date(meta.at))}${meta.by ? ` by ${meta.by}` : ""}` : "Office sections your college has added."}
              </CardDescription>
            </div>
            <Button onClick={() => { setDraft(""); setAddOpen(true); }} disabled={loading || atLimit} className="h-10 shrink-0">
              <Plus className="mr-2 size-4" />Add Unit
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {atLimit && <p className="text-xs text-muted-foreground">Your college has {MAX_OFFICE_UNITS} units, the most allowed. Delete one to add another.</p>}
            {units.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search units" className="pl-9" aria-label="Search units" />
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 animate-shimmer rounded-xl border bg-muted" />)}
              </div>
            ) : units.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
                <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary"><Building2 className="size-5" /></div>
                <div className="space-y-1">
                  <p className="text-base font-medium">No units yet</p>
                  <p className="text-sm text-muted-foreground">Add IQAC, Accounts or any other office section your staff work in.</p>
                </div>
                <Button onClick={() => { setDraft(""); setAddOpen(true); }}><Plus className="mr-2 size-4" />Add Unit</Button>
              </div>
            ) : shown.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No unit matches &quot;{query.trim()}&quot;.</p>
            ) : (
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {shown.map((u) => {
                  const s = staff?.[u];
                  return (
                    <li key={u} className="flex flex-col gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20">
                      <div className="flex items-start gap-3">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary">{initials(u)}</div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold" title={u}>{u}</p>
                          <p className="text-xs text-muted-foreground">{s ? staffLabel(s.count) : "Office unit"}</p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t pt-3">
                        <Button variant="ghost" size="sm" onClick={() => setViewing(u)} disabled={!s}>
                          <Users className="mr-2 size-4" />View Staff
                        </Button>
                        <Button
                          variant="ghost" size="sm" disabled={saving} aria-label={`Delete ${u}`}
                          className="text-muted-foreground hover:bg-red-50 hover:text-destructive"
                          onClick={() => setPendingDelete(u)}
                        >
                          <Trash2 className="mr-2 size-4" />Delete
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Side column */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-1">
              <CardTitle>Built-in Units</CardTitle>
              <CardDescription>Every college has these. Each has its own head login, so they can&apos;t be deleted.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-10 animate-shimmer rounded-md bg-muted" />)}</div>
              ) : (
                <ul className="divide-y rounded-md border">
                  {builtIn.map((b) => {
                    const s = staff?.[b];
                    return (
                      <li key={b}>
                        <button
                          type="button" onClick={() => setViewing(b)} disabled={!s}
                          className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
                        >
                          <Lock className="size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">{b}</span>
                          {s && <span className="text-xs tabular-nums text-muted-foreground">{s.count}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2"><Info className="size-5 text-primary" />How Units Work</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3 text-sm">
                {[
                  "Add the office sections your college has (IQAC, Accounts ...).",
                  "They appear in the Department list when you add or edit a non-technical supporting staff member.",
                  "Staff in a unit check in themselves; the College Office, Principal and Vice Principal can mark their attendance. The Exam Cell, Library and T&P heads also mark their own unit's staff.",
                  "To delete a unit, first move its staff to another unit or department.",
                ].map((t, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums">{i + 1}</span>
                    <span className="text-muted-foreground">{t}</span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Add a unit */}
      <Dialog open={addOpen} onOpenChange={(o) => { if (!saving) setAddOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Unit</DialogTitle>
            <DialogDescription>The unit appears in the Department list for non-technical supporting staff.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="unit-name">Unit Name *</Label>
              <Input
                id="unit-name" value={draft} maxLength={MAX_UNIT_NAME} placeholder="e.g. IQAC" autoFocus disabled={saving}
                className={draftProblem ? "border-destructive" : undefined}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(draft); } }}
              />
              {draftProblem
                ? <p className="text-xs text-destructive">{draftProblem}</p>
                : <p className="text-xs text-muted-foreground">Up to {MAX_UNIT_NAME} characters. An academic department&apos;s name can&apos;t be used.</p>}
            </div>
            {suggestions.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">Common units</p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s} type="button" disabled={saving}
                      className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50 ${sameName(draft.trim(), s) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}
                      onClick={() => setDraft(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setAddOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void add(draft)} loading={saving} disabled={!draftName || !!draftProblem}>Add Unit</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Staff in a unit */}
      <Dialog open={!!viewing && !!viewed} onOpenChange={(o) => { if (!o) setViewing(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{viewing}</DialogTitle>
            <DialogDescription>{viewed ? staffLabel(viewed.count) : ""}</DialogDescription>
          </DialogHeader>
          {viewed && viewed.count > 0
            ? <StaffList staff={viewed} />
            : <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No staff in this unit yet.</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            {viewingCustom && (
              <Button
                variant="outline" className="text-destructive hover:text-destructive"
                onClick={() => { const v = viewing; setViewing(null); setPendingDelete(v); }}
              >
                <Trash2 className="mr-2 size-4" />Delete Unit
              </Button>
            )}
            <Button variant="outline" onClick={() => setViewing(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unit with staff: deleting is blocked; list who to move first. */}
      <Dialog open={blocked} onOpenChange={(o) => { if (!o) setPendingDelete(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Unable to Delete {pendingDelete}</DialogTitle>
            <DialogDescription>
              {pendingDelete} still has {staffLabel(deleting?.count ?? 0).toLowerCase()}. Move or remove all of them first, then delete the unit.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Open each person, choose Edit, and change their Department to another unit or department.
          </div>
          {deleting && <StaffList staff={deleting} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Empty unit (or counts not loaded - the server still refuses one with staff): confirm. */}
      <ConfirmDialog
        open={!!pendingDelete && !blocked}
        onOpenChange={(o) => { if (!o && !saving) setPendingDelete(null); }}
        title={`Delete ${pendingDelete ?? ""}?`}
        description={`${pendingDelete ?? ""} has no staff. It will be removed from the Department list for supporting staff. You can add it again later.`}
        confirmLabel="Delete Unit"
        variant="destructive"
        loading={saving}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function Stat({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string | null; hint: string }) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">{icon}</div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          {value === null
            ? <div className="mt-1 h-7 w-12 animate-shimmer rounded-md bg-muted" />
            : <p className="text-2xl font-semibold tabular-nums">{value}</p>}
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function StaffList({ staff }: { staff: UnitStaff }) {
  return (
    <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
      {staff.people.map((p) => (
        <li key={p.id} className="flex items-center gap-3 px-3 py-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">{initials(p.name)}</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{p.name}</p>
            {p.employeeId && <p className="text-xs text-muted-foreground">{p.employeeId}</p>}
          </div>
          <Link href={`/college-office/non-technical-staff/${p.id}/edit`} className="rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10">Edit</Link>
        </li>
      ))}
      {staff.count > staff.people.length && (
        <li className="px-3 py-2 text-xs text-muted-foreground">and {staff.count - staff.people.length} more</li>
      )}
    </ul>
  );
}
