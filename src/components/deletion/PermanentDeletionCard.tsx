"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { PERMANENT_DELETION_KEY } from "@/lib/deletion/visibility";
import { formatDate } from "@/lib/utils";
import type { DeletionImpact } from "@/lib/deletion/impact";

type FilterKey = "course" | "department" | "year" | "section" | "status" | "designation";
interface DeletablePerson { id: string; name: string; detail?: string; filters: Partial<Record<FilterKey, string>> }

interface Failure { id: string; name: string; reason: string; canOverride?: boolean }
interface BackupRow { id: string; name: string; department: string; reason: string; deletedByName: string; deletedAt: string; purgeAfter: string; status: string; loginNotDisabled: boolean }

const NOUN = { student: "Students", faculty: "Faculty", staff: "Supporting Staff" } as const;
/** Rows drawn at once; search and filters narrow a longer list. */
const SHOWN_LIMIT = 200;
const ALL = "all";
/** The server's limit per "what is affected" request. */
const IMPACT_BATCH = 100;

async function loadImpact(kind: keyof typeof NOUN, ids: string[]): Promise<DeletionImpact> {
  const total: DeletionImpact = { blocked: [], loginsOff: 0, loginsKept: 0, related: [] };
  for (let i = 0; i < ids.length; i += IMPACT_BATCH) {
    const res = await fetch(`/api/college/permanent-deletion?view=impact&kind=${kind}&ids=${ids.slice(i, i + IMPACT_BATCH).map(encodeURIComponent).join(",")}`);
    const json = (await res.json()) as DeletionImpact & { error?: string };
    if (!res.ok) throw new Error(json.error);
    total.blocked.push(...json.blocked);
    total.loginsOff += json.loginsOff;
    total.loginsKept += json.loginsKept;
    for (const r of json.related) {
      const same = total.related.find((t) => t.label === r.label);
      if (same) same.count += r.count;
      else total.related.push({ ...r });
    }
  }
  return total;
}
const STAFF_FILTERS: [FilterKey, string][] = [["department", "Department"], ["designation", "Designation"], ["status", "Status"]];
/** In order: a filter's choices come from the records the filters before it leave. */
const FILTERS: Record<keyof typeof NOUN, [FilterKey, string][]> = {
  student: [["course", "Course"], ["department", "Department"], ["year", "Year"], ["section", "Section"], ["status", "Status"]],
  faculty: STAFF_FILTERS,
  staff: STAFF_FILTERS,
};
const optionLabel = (key: FilterKey, value: string) => key === "status"
  ? value.toLowerCase().split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
  : key === "year" ? `Year ${value}` : value;

// The one place to delete a student, faculty member or supporting staff: a danger zone below the list, with the
// 30-day backup beside it. The server (api/college/permanent-deletion) checks who may delete whom.
// The dialog loads its own list: the filters, paging and ticks of the page behind it play no part.
export function PermanentDeletionCard({ kind, onChanged }: {
  kind: keyof typeof NOUN;
  onChanged: () => void;
}) {
  const { hiddenItems, loading: visibilityLoading } = useNavVisibility();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"delete" | "backup">("delete");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  // The person's own sign-in password, checked by the server (lib/auth/passwordConfirm.ts).
  const [password, setPassword] = useState("");
  const [failed, setFailed] = useState<Failure[]>([]);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<BackupRow[] | null>(null);
  const [version, setVersion] = useState(0);
  const [people, setPeople] = useState<DeletablePerson[] | null>(null);

  const [chosen, setChosen] = useState<Partial<Record<FilterKey, string>>>({});
  // What deleting the ticked records would touch. Kept with the ticks it was worked out for: changing them asks again.
  const [impact, setImpact] = useState<{ of: Set<string>; data: DeletionImpact } | null>(null);
  const shownImpact = impact?.of === picked ? impact.data : null;

  const { filtered, options } = useMemo(() => {
    let rows = people ?? [];
    const options: { key: FilterKey; label: string; values: string[] }[] = [];
    for (const [key, label] of FILTERS[kind]) {
      const values = [...new Set(rows.map((p) => p.filters[key] ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      options.push({ key, label, values });
      const value = chosen[key];
      if (value) rows = rows.filter((p) => p.filters[key] === value);
    }
    return { filtered: rows, options };
  }, [people, chosen, kind]);
  const matching = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? filtered.filter((p) => `${p.name} ${p.detail ?? ""}`.toLowerCase().includes(q)) : filtered;
  }, [filtered, search]);
  // Ticks survive a filter change, so say when some of them are out of sight: they are deleted too.
  const hiddenPicked = picked.size - matching.filter((p) => picked.has(p.id)).length;

  /** Choosing a filter clears the ones after it, whose choices depend on it. */
  function choose(index: number, value: string) {
    setChosen((prev) => {
      const next: Partial<Record<FilterKey, string>> = {};
      FILTERS[kind].forEach(([key], i) => { if (i < index && prev[key]) next[key] = prev[key]; });
      if (value !== ALL) next[FILTERS[kind][index][0]] = value;
      return next;
    });
  }
  const shown = matching.slice(0, SHOWN_LIMIT);
  const allShownPicked = shown.length > 0 && shown.every((p) => picked.has(p.id));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/college/permanent-deletion?view=people&kind=${kind}`);
        const json = (await res.json()) as { people?: DeletablePerson[]; error?: string };
        if (!res.ok) throw new Error(json.error);
        if (!cancelled) setPeople(json.people ?? []);
      } catch {
        if (cancelled) return;
        setPeople([]);
        toast({ variant: "destructive", title: "Unable to load the list" });
      }
    })();
    return () => { cancelled = true; };
  }, [open, kind, version]);

  useEffect(() => {
    if (!open || tab !== "backup") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/college/permanent-deletion?kind=${kind}`);
        const json = (await res.json()) as { records?: BackupRow[]; error?: string };
        if (!res.ok) throw new Error(json.error);
        if (!cancelled) setBackup(json.records ?? []);
      } catch {
        if (!cancelled) toast({ variant: "destructive", title: "Unable to load the backup" });
      }
    })();
    return () => { cancelled = true; };
  }, [open, tab, kind, version]);

  function reset() {
    setPicked(new Set());
    setReason("");
    setConfirm("");
    setPassword("");
    setFailed([]);
    setSearch("");
    setChosen({});
    setTab("delete");
    setBackup(null);
    setPeople(null);
    setImpact(null);
  }

  async function review() {
    setBusy(true);
    setFailed([]);
    try {
      setImpact({ of: picked, data: await loadImpact(kind, [...picked]) });
    } catch (err) {
      toast({ variant: "destructive", title: (err instanceof Error && err.message) || "Unable to check the selected records" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(ids: string[], overrideBlockers = false) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/permanent-deletion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, ids, reason, confirm, overrideBlockers, password }),
      });
      const json = (await res.json()) as { deleted?: string[]; failed?: Failure[]; error?: string; code?: string };
      if (!res.ok) { if (json.code === "PASSWORD_INCORRECT") setPassword(""); throw new Error(json.error); }
      setFailed(json.failed ?? []);
      setPicked(new Set());
      const n = json.deleted?.length ?? 0;
      if (n > 0) {
        toast({ variant: "success", title: `${n} record${n === 1 ? "" : "s"} deleted.` });
        setVersion((v) => v + 1);
        onChanged();
      }
    } catch (err) {
      toast({ variant: "destructive", title: (err instanceof Error && err.message) || "Unable to delete the records" });
    } finally {
      setBusy(false);
    }
  }

  async function restore(row: BackupRow) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/permanent-deletion", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, id: row.id }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error);
      toast({ variant: "success", title: `${row.name} restored.` });
      setVersion((v) => v + 1);
      onChanged();
    } catch (err) {
      toast({ variant: "destructive", title: (err instanceof Error && err.message) || "Unable to restore the record" });
    } finally {
      setBusy(false);
    }
  }

  const ready = picked.size > 0 && reason.trim() !== "" && confirm === "DELETE" && password !== "";
  const overridable = failed.filter((f) => f.canOverride);

  if (visibilityLoading || hiddenItems.includes(PERMANENT_DELETION_KEY)) return null;

  return (
    <>
      <Card className="border-destructive">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div>
            <h3 className="text-sm font-semibold text-destructive">Danger Zone</h3>
            <p className="text-sm text-muted-foreground">Delete records permanently. They can be restored for 30 days.</p>
          </div>
          <Button variant="outline" className="text-destructive" onClick={() => setOpen(true)}>Permanent Deletion</Button>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(o) => { if (!busy) { setOpen(o); if (!o) reset(); } }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Permanent Deletion - {NOUN[kind]}</DialogTitle>
            <DialogDescription>A deleted record is kept in the backup for 30 days, with its login switched off.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Button size="sm" variant={tab === "delete" ? "default" : "outline"} onClick={() => setTab("delete")}>Delete</Button>
            <Button size="sm" variant={tab === "backup" ? "default" : "outline"} onClick={() => setTab("backup")}>Backup</Button>
          </div>

          {tab === "delete" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {options.map(({ key, label, values }, i) => (
                  <Select key={key} value={chosen[key] ?? ALL} onValueChange={(v) => choose(i, v)}>
                    <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>{label}: All</SelectItem>
                      {values.map((v) => <SelectItem key={v} value={v}>{optionLabel(key, v)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ))}
              </div>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === "student" ? "Search by name or Regd. No" : "Search by name or Employee ID"} />
              <div className="max-h-56 divide-y overflow-y-auto rounded-md border">
                {people === null ? (
                  <p className="p-4 text-sm text-muted-foreground">Loading...</p>
                ) : shown.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">No matching records.</p>
                ) : shown.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <Checkbox
                      checked={picked.has(p.id)}
                      onCheckedChange={(c) => setPicked((prev) => { const next = new Set(prev); if (c) next.add(p.id); else next.delete(p.id); return next; })}
                    />
                    <span>{p.name}</span>
                    {p.detail && <span className="text-xs text-muted-foreground">{p.detail}</span>}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={allShownPicked}
                    disabled={shown.length === 0}
                    onCheckedChange={(c) => setPicked((prev) => { const next = new Set(prev); for (const p of shown) { if (c) next.add(p.id); else next.delete(p.id); } return next; })}
                  />
                  Select All Shown
                </label>
                <p className="text-xs text-muted-foreground">
                  {picked.size} selected{hiddenPicked > 0 ? ` (${hiddenPicked} hidden by the filters)` : ""}.
                  {matching.length > shown.length ? ` Showing ${shown.length} of ${matching.length}.` : ` ${matching.length} listed.`}
                </p>
                {picked.size > 0 && <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear Selection</Button>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="deletion-reason">Reason</Label>
                <Textarea id="deletion-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deletion-confirm">Type DELETE to Confirm</Label>
                <Input id="deletion-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
                <Label htmlFor="deletion-password">Your Password</Label>
                <Input id="deletion-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
                <p className="text-xs text-muted-foreground">Enter the password you sign in with, to confirm it is you.</p>
              </div>
              {failed.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Not Deleted ({failed.length})</p>
                  <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
                    {failed.map((f) => (
                      <li key={f.id} className="px-3 py-2 text-xs"><span className="font-medium">{f.name}</span> - <span className="text-destructive">{f.reason}</span></li>
                    ))}
                  </ul>
                  {overridable.length > 0 && (
                    <Button size="sm" variant="outline" className="text-destructive" loading={busy} disabled={!reason.trim() || confirm !== "DELETE" || !password} onClick={() => void remove(overridable.map((f) => f.id), true)}>
                      Delete Anyway (Test College)
                    </Button>
                  )}
                </div>
              )}
              {shownImpact && <ImpactSummary impact={shownImpact} picked={picked.size} />}
              <div className="flex justify-end">
                {shownImpact ? (
                  <Button variant="destructive" loading={busy} disabled={!ready} onClick={() => void remove([...picked])}>
                    Delete {picked.size > 0 ? picked.size : ""}
                  </Button>
                ) : (
                  <Button variant="outline" loading={busy} disabled={picked.size === 0} onClick={() => void review()}>
                    Show What Is Affected
                  </Button>
                )}
              </div>
            </div>
          ) : backup === null ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : backup.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing in the backup.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {backup.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {[r.department, `Deleted ${formatDate(new Date(r.deletedAt))} by ${r.deletedByName}`, `Kept until ${formatDate(new Date(r.purgeAfter))}`].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-xs text-muted-foreground">{r.reason}</p>
                    {r.loginNotDisabled && <p className="text-xs text-destructive">Login not disabled.</p>}
                  </div>
                  {r.status === "PENDING" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void restore(r)}>Restore</Button>}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ImpactSummary({ impact, picked }: { impact: DeletionImpact; picked: number }) {
  const erased = impact.related.filter((r) => !r.kept);
  const kept = impact.related.filter((r) => r.kept);
  const list = (rows: DeletionImpact["related"]) => rows.map((r) => `${r.label}: ${r.count}`).join(", ");
  return (
    <div role="status" className="space-y-2 rounded-md border p-3 text-sm">
      <p className="font-medium">What Is Affected</p>
      <ul className="list-disc space-y-1 pl-4">
        <li>{picked - impact.blocked.length} of {picked} selected can be deleted.</li>
        <li>{impact.loginsOff} login{impact.loginsOff === 1 ? "" : "s"} will be switched off.</li>
        {impact.loginsKept > 0 && <li>{impact.loginsKept} linked login{impact.loginsKept === 1 ? " is" : "s are"} used for something else and will stay on.</li>}
        {erased.length > 0 && <li>Erased with the record after 30 days - {list(erased)}.</li>}
        {kept.length > 0 && <li>Kept in the college&apos;s books - {list(kept)}.</li>}
      </ul>
      {impact.blocked.length > 0 && (
        <>
          <p className="font-medium text-destructive">Will Not Be Deleted ({impact.blocked.length})</p>
          <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
            {impact.blocked.map((b) => (
              <li key={b.id} className="px-3 py-2 text-xs"><span className="font-medium">{b.name}</span> - <span className="text-destructive">{b.reason}</span></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
