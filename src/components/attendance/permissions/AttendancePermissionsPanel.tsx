"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock3, History, Pencil, Plus, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { dmy, formatDateTime } from "@/lib/utils";
import { permissionPhase, weekdaysLabel, type AttendancePermission } from "@/lib/attendance/attendancePermission";
import { PermissionDialog, type PermissionPerson, type PermissionSettings } from "./PermissionDialog";

type Row = AttendancePermission & { canEdit: boolean };
type Phase = "ACTIVE" | "UPCOMING" | "ENDED" | "REVOKED";
const PHASE_LABEL: Record<Phase, string> = { ACTIVE: "Active", UPCOMING: "Upcoming", ENDED: "Ended", REVOKED: "Withdrawn" };
const PHASE_CLASS: Record<Phase, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  UPCOMING: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  ENDED: "bg-muted text-muted-foreground",
  REVOKED: "bg-muted text-muted-foreground",
};

// Faculty Attendance > Permissions (HOD for their faculty; Principal / VP for anyone): standing check-in / check-out
// permissions over a date range (lib/attendance/attendancePermission.ts).
export function AttendancePermissionsPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [people, setPeople] = useState<PermissionPerson[]>([]);
  const [settings, setSettings] = useState<PermissionSettings | null>(null);
  const [filter, setFilter] = useState<"CURRENT" | "PAST">("CURRENT");
  const [search, setSearch] = useState("");
  const [giving, setGiving] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [ending, setEnding] = useState<Row | null>(null);
  const [endReason, setEndReason] = useState("");
  const [endBusy, setEndBusy] = useState(false);
  const [historyOf, setHistoryOf] = useState<Row | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/attendance/permissions", { cache: "no-store" })
      .then(async (res) => {
        const d = (await res.json()) as { permissions?: Row[]; people?: PermissionPerson[]; settings?: PermissionSettings; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load the permissions.");
        if (cancelled) return;
        setRows(d.permissions ?? []); setPeople(d.people ?? []); setSettings(d.settings ?? null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setRows([]);
        toast({ variant: "destructive", title: (e as Error).message });
      });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const today = settings?.today ?? "";
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? [])
      .map((r) => ({ ...r, phase: permissionPhase(r, today) as Phase }))
      .filter((r) => (filter === "CURRENT" ? r.phase === "ACTIVE" || r.phase === "UPCOMING" : r.phase === "ENDED" || r.phase === "REVOKED"))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.department.toLowerCase().includes(q))
      .sort((a, b) => (filter === "CURRENT" ? a.from.localeCompare(b.from) : b.to.localeCompare(a.to)));
  }, [rows, filter, search, today]);

  async function end() {
    if (!ending) return;
    setEndBusy(true);
    try {
      const res = await fetch(`/api/college/attendance/permissions/${ending.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "END", reason: endReason, expectedUpdatedAt: ending.updatedAt }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to end the permission.");
      toast({ title: "Permission ended." });
      setEnding(null);
      load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setEndBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            options={[{ key: "CURRENT", label: "Active & Upcoming" }, { key: "PAST", label: "Ended" }]}
            value={filter}
            onChange={(k) => setFilter(k as "CURRENT" | "PAST")}
          />
          <Input className="h-9 w-56" placeholder="Search name or department" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button onClick={() => setGiving(true)} disabled={!settings || people.length === 0}>
          <Plus className="h-4 w-4 mr-1" />Give Permission
        </Button>
      </div>

      {rows === null ? (
        <div className="h-32 animate-pulse rounded-lg border bg-muted/30" />
      ) : shown.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
          <Clock3 className="mx-auto mb-2 h-7 w-7 text-muted-foreground/60" />
          {filter === "CURRENT" ? "No active permissions. Use Give Permission for someone allowed to come later or leave earlier for a period." : "No ended permissions."}
        </CardContent></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y">
            {shown.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{r.name}</p>
                    <span className="text-xs text-muted-foreground">{r.department}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PHASE_CLASS[r.phase]}`}>{PHASE_LABEL[r.phase]}</span>
                  </div>
                  <p className="text-sm">
                    {r.checkInBy && <>Check in by <strong>{r.checkInBy}</strong></>}
                    {r.checkInBy && r.checkOutFrom && " · "}
                    {r.checkOutFrom && <>Check out from <strong>{r.checkOutFrom}</strong></>}
                  </p>
                  <p className="text-xs text-muted-foreground">{dmy(r.from)} to {dmy(r.to)} · {weekdaysLabel(r.weekdays)}</p>
                  <p className="text-xs text-muted-foreground">{r.reason} · Given by {r.grantedByName}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setHistoryOf(r)}><History className="h-3.5 w-3.5 mr-1" />History</Button>
                  {r.canEdit && (r.phase === "ACTIVE" || r.phase === "UPCOMING") && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)}><Pencil className="h-3.5 w-3.5 mr-1" />Edit</Button>
                      <Button size="sm" variant="outline" onClick={() => { setEndReason(""); setEnding(r); }}><XCircle className="h-3.5 w-3.5 mr-1" />End</Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <PermissionDialog open={giving} onOpenChange={setGiving} people={people} settings={settings} onSaved={load} />
      <PermissionDialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }} people={people} settings={settings} editing={editing} onSaved={load} />

      <Dialog open={!!ending} onOpenChange={(o) => { if (!o) setEnding(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>End Permission - {ending?.name}</DialogTitle>
            <DialogDescription>It stops from today. Days before today keep it; today is judged again if already checked in.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="end-reason">Reason</Label>
            <Textarea id="end-reason" rows={2} maxLength={500} value={endReason} onChange={(e) => setEndReason(e.target.value)} />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEnding(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => void end()} loading={endBusy} disabled={!endReason.trim()}>End Permission</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!historyOf} onOpenChange={(o) => { if (!o) setHistoryOf(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>History - {historyOf?.name}</DialogTitle></DialogHeader>
          <ul className="space-y-2 text-sm">
            {[...(historyOf?.history ?? [])].reverse().map((h, i) => (
              <li key={i}>
                <p className="font-medium">{h.action === "GRANTED" ? "Given" : h.action === "EDITED" ? "Changed" : "Ended"} by {h.byName}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(new Date(h.at))}{h.note ? ` · ${h.note}` : ""}</p>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
