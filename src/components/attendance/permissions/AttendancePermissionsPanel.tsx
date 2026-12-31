"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock3, History, Pencil, Plus, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { dmy, formatDateTime } from "@/lib/utils";
import { permissionPhase, WEEKDAY_LABELS, weekdaysLabel, type AttendancePermission } from "@/lib/attendance/attendancePermission";
import { PermissionDialog, type PermissionSettings } from "./PermissionDialog";

type Row = AttendancePermission & { canEdit: boolean; withUnitHead?: boolean };
type Phase = "PENDING" | "ACTIVE" | "UPCOMING" | "ENDED" | "REVOKED" | "REJECTED" | "CANCELLED";
type FilterTab = "PENDING" | "CURRENT" | "PAST";
type ClassAfter = { weekday: number; periodNumber: number; startTime: string; endTime: string; subjectName: string };

const PHASE_LABEL: Record<Phase, string> = {
  PENDING: "Pending",
  ACTIVE: "Active",
  UPCOMING: "Upcoming",
  ENDED: "Ended",
  REVOKED: "Withdrawn",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
const PHASE_CLASS: Record<Phase, string> = {
  PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  UPCOMING: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  ENDED: "bg-muted text-muted-foreground",
  REVOKED: "bg-muted text-muted-foreground",
  REJECTED: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  CANCELLED: "bg-muted text-muted-foreground",
};
const HISTORY_LABEL: Record<string, string> = {
  REQUESTED: "Requested",
  APPROVED: "Accepted",
  MODIFIED_AND_APPROVED: "Modified & Accepted",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  GRANTED: "Given",
  EDITED: "Changed",
  ENDED: "Ended",
};
const ROLE_LABEL: Record<string, string> = { PANEL_MEMBER: "Faculty", HOD: "HOD" };

// Faculty Attendance > Permissions (HOD for their faculty; Principal / VP for HODs / unit heads / college-wide):
// review incoming requests (Accept, Reject, Modify -> Done) and manage active permissions.
// With `unitId`: a Functional Unit head's view of that unit's members (judged on the unit's timings).
export function AttendancePermissionsPanel({ unitId }: { unitId?: string } = {}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [settings, setSettings] = useState<PermissionSettings | null>(null);
  const [filter, setFilter] = useState<FilterTab>("PENDING");
  const [search, setSearch] = useState("");
  const [giving, setGiving] = useState(false);
  const [modifying, setModifying] = useState<Row | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectBusy, setRejectBusy] = useState(false);
  const [acceptBusyId, setAcceptBusyId] = useState<string | null>(null);
  const [acceptWarn, setAcceptWarn] = useState<{ row: Row; classes: ClassAfter[] } | null>(null);
  const [ending, setEnding] = useState<Row | null>(null);
  const [endReason, setEndReason] = useState("");
  const [endBusy, setEndBusy] = useState(false);
  const [historyOf, setHistoryOf] = useState<Row | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/college/attendance/permissions${unitId ? `?unit=${encodeURIComponent(unitId)}` : ""}`, { cache: "no-store" })
      .then(async (res) => {
        const d = (await res.json()) as { permissions?: Row[]; settings?: PermissionSettings; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load the permissions.");
        if (cancelled) return;
        setRows(d.permissions ?? []); setSettings(d.settings ?? null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setRows([]);
        toast({ variant: "destructive", title: (e as Error).message });
      });
    return () => { cancelled = true; };
  }, [reloadKey, unitId]);

  const today = settings?.today ?? "";
  const pendingCount = useMemo(
    () => (rows ?? []).filter((r) => permissionPhase(r, today) === "PENDING").length,
    [rows, today],
  );
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? [])
      .map((r) => ({ ...r, phase: permissionPhase(r, today) as Phase }))
      .filter((r) => {
        if (filter === "PENDING") return r.phase === "PENDING";
        if (filter === "CURRENT") return r.phase === "ACTIVE" || r.phase === "UPCOMING";
        return r.phase === "ENDED" || r.phase === "REVOKED" || r.phase === "REJECTED" || r.phase === "CANCELLED";
      })
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.department.toLowerCase().includes(q))
      .sort((a, b) => (filter === "CURRENT" ? a.from.localeCompare(b.from) : b.updatedAt.localeCompare(a.updatedAt)));
  }, [rows, filter, search, today]);

  async function accept(row: Row, confirmed: boolean) {
    setAcceptBusyId(row.id);
    try {
      if (row.checkOutFrom && !confirmed) {
        const dry = await fetch(`/api/college/attendance/permissions/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "APPROVE", expectedUpdatedAt: row.updatedAt, dryRun: true }),
        });
        const dd = (await dry.json()) as { classesAfter?: Record<string, ClassAfter[]>; error?: string };
        if (!dry.ok) throw new Error(dd.error ?? "Unable to check the timetable.");
        const list = dd.classesAfter ? Object.values(dd.classesAfter).flat() : [];
        if (list.length > 0) {
          setAcceptWarn({ row, classes: list });
          return;
        }
      }
      const res = await fetch(`/api/college/attendance/permissions/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE", expectedUpdatedAt: row.updatedAt }),
      });
      const d = (await res.json()) as { error?: string; rejudged?: { lateRemoved: number; lateAdded: number } };
      if (!res.ok) throw new Error(d.error ?? "Unable to accept the request.");
      const r = d.rejudged;
      const extra = r && (r.lateRemoved || r.lateAdded)
        ? ` Late days re-checked: ${r.lateRemoved} no longer late${r.lateAdded ? `, ${r.lateAdded} now late` : ""}.` : "";
      toast({ title: `Request accepted.${extra}` });
      setAcceptWarn(null);
      load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setAcceptBusyId(null);
    }
  }

  async function reject() {
    if (!rejecting) return;
    setRejectBusy(true);
    try {
      const res = await fetch(`/api/college/attendance/permissions/${rejecting.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REJECT", reason: rejectReason, expectedUpdatedAt: rejecting.updatedAt }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to reject the request.");
      toast({ title: "Request rejected." });
      setRejecting(null);
      load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setRejectBusy(false);
    }
  }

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
            options={[
              { key: "PENDING", label: pendingCount > 0 ? `Pending Requests (${pendingCount})` : "Pending Requests" },
              { key: "CURRENT", label: "Active & Upcoming" },
              { key: "PAST", label: "Ended & Rejected" },
            ]}
            value={filter}
            onChange={(k) => setFilter(k as FilterTab)}
          />
          <Input className="h-9 w-56" placeholder="Search name or department" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button size="sm" onClick={() => setGiving(true)}><Plus className="h-4 w-4 mr-1" />Give Permission</Button>
      </div>

      {rows === null ? (
        <div className="h-32 animate-pulse rounded-lg border bg-muted/30" />
      ) : shown.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
          <Clock3 className="mx-auto mb-2 h-7 w-7 text-muted-foreground/60" />
          {filter === "PENDING"
            ? "No pending permission requests."
            : filter === "CURRENT"
              ? "No active permissions."
              : "No ended or rejected permissions."}
        </CardContent></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y">
            {shown.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{r.name}</p>
                    <span className="text-xs text-muted-foreground">{ROLE_LABEL[r.role] ?? r.role} · {r.department}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PHASE_CLASS[r.phase]}`}>{PHASE_LABEL[r.phase]}</span>
                    {r.withUnitHead && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">With Unit Head</span>}
                  </div>
                  <p className="text-sm">
                    {r.checkInBy && <>Check in by <strong>{r.checkInBy}</strong></>}
                    {r.checkInBy && r.checkOutFrom && " · "}
                    {r.checkOutFrom && <>Check out from <strong>{r.checkOutFrom}</strong></>}
                  </p>
                  <p className="text-xs text-muted-foreground">{dmy(r.from)} to {dmy(r.to)} · {weekdaysLabel(r.weekdays)}</p>
                  {r.requestedRange && (
                    <p className="text-xs text-sky-700 dark:text-sky-300">
                      Originally requested: {dmy(r.requestedRange.from)} to {dmy(r.requestedRange.to)} · {weekdaysLabel(r.requestedRange.weekdays)}
                      {r.requestedRange.checkInBy ? ` · In ${r.requestedRange.checkInBy}` : ""}
                      {r.requestedRange.checkOutFrom ? ` · Out ${r.requestedRange.checkOutFrom}` : ""}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Reason: {r.reason}
                    {r.grantedByName ? ` · Accepted by ${r.grantedByName}` : ""}
                    {r.phase === "REJECTED" && r.decidedByName ? ` · Rejected by ${r.decidedByName}` : ""}
                  </p>
                  {r.decisionNote && (
                    <p className={`text-xs ${r.phase === "REJECTED" ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}`}>
                      {r.phase === "REJECTED" ? "Rejection reason: " : "Note: "}{r.decisionNote}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setHistoryOf(r)}><History className="h-3.5 w-3.5 mr-1" />History</Button>
                  {r.canEdit && r.phase === "PENDING" && (
                    <>
                      <Button size="sm" onClick={() => void accept(r, false)} loading={acceptBusyId === r.id}>
                        <Check className="h-3.5 w-3.5 mr-1" />Accept
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setModifying(r)}>
                        <Pencil className="h-3.5 w-3.5 mr-1" />Modify
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => { setRejectReason(""); setRejecting(r); }}>
                        <XCircle className="h-3.5 w-3.5 mr-1" />Reject
                      </Button>
                    </>
                  )}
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

      <PermissionDialog open={giving} onOpenChange={setGiving} mode="GIVE" settings={settings} unitId={unitId} onSaved={() => { setFilter("CURRENT"); load(); }} />
      <PermissionDialog open={!!modifying} onOpenChange={(o) => { if (!o) setModifying(null); }} mode="MODIFY_APPROVE" settings={settings} editing={modifying} unitId={unitId} onSaved={load} />
      <PermissionDialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }} mode="EDIT" settings={settings} editing={editing} unitId={unitId} onSaved={load} />

      <Dialog open={!!acceptWarn} onOpenChange={(o) => { if (!o) setAcceptWarn(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Accept Permission - {acceptWarn?.row.name}</DialogTitle>
            <DialogDescription>
              These classes run after {acceptWarn?.row.checkOutFrom}. Each must be adjusted to a colleague on the day, or the timetable changed.
            </DialogDescription>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            {acceptWarn?.classes.map((c) => `${WEEKDAY_LABELS[c.weekday]} P${c.periodNumber} ${c.startTime}-${c.endTime} ${c.subjectName}`).join(" · ")}
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAcceptWarn(null)}>Cancel</Button>
            <Button onClick={() => acceptWarn && void accept(acceptWarn.row, true)} loading={!!acceptWarn && acceptBusyId === acceptWarn.row.id}>
              Accept Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!rejecting} onOpenChange={(o) => { if (!o) setRejecting(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Request - {rejecting?.name}</DialogTitle>
            <DialogDescription>Provide a reason so {rejecting?.name} knows why this permission request was rejected.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reject-reason">Reason</Label>
            <Textarea id="reject-reason" rows={2} maxLength={500} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => void reject()} loading={rejectBusy} disabled={!rejectReason.trim()}>Reject Request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
                <p className="font-medium">{HISTORY_LABEL[h.action] ?? h.action} by {h.byName}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(new Date(h.at))}{h.note ? ` · ${h.note}` : ""}</p>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
