"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { WEEKDAYS, WEEKDAY_LABELS, addDays, type AttendancePermission } from "@/lib/attendance/attendancePermission";

export interface PermissionPerson { uid: string; name: string; department: string; role: string }
export interface PermissionSettings { lateAfter: string; endTime: string | null; today: string; windowStart: string }
type ClassAfter = { weekday: number; periodNumber: number; startTime: string; endTime: string; subjectName: string };

const ROLE_LABEL: Record<string, string> = { PANEL_MEMBER: "Faculty", HOD: "HOD" };

// Give (several people at once) or edit an Attendance Permission (Faculty Attendance > Permissions). A Check Out
// From time first asks the server which classes run after it (dry run) and shows them before saving.
type DialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  people: PermissionPerson[];
  /** Not given (the daily report's Permission button): loaded when the dialog opens. */
  settings?: PermissionSettings | null;
  editing?: (AttendancePermission & { canEdit?: boolean }) | null;
  preset?: { uid: string; date: string } | null;
  onSaved: () => void;
};

export function PermissionDialog(props: DialogProps) {
  const { open, settings: given } = props;
  const [loaded, setLoaded] = useState<PermissionSettings | null>(null);
  const settings = given ?? loaded;
  useEffect(() => {
    if (!open || given || loaded) return;
    let cancelled = false;
    fetch("/api/college/attendance/permissions?settings=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ settings?: PermissionSettings } | null>)
      .then((d) => { if (!cancelled && d?.settings) setLoaded(d.settings); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, given, loaded]);
  // Keyed: the form starts fresh from the props each time it opens (and once the settings arrive).
  const key = `${open}-${props.editing?.id ?? ""}-${props.preset?.uid ?? ""}-${props.preset?.date ?? ""}-${settings?.today ?? ""}`;
  return <PermissionForm key={key} {...props} settings={settings} />;
}

function PermissionForm({ open, onOpenChange, people, settings, editing, preset, onSaved }: DialogProps) {
  const start = preset?.date ?? settings?.today ?? "";
  const [uids, setUids] = useState<string[]>(editing ? [editing.uid] : preset ? [preset.uid] : []);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState(editing?.from ?? start);
  const [to, setTo] = useState(editing?.to ?? (start ? addDays(start, 29) : ""));
  const [weekdays, setWeekdays] = useState<number[]>(editing?.weekdays ?? [...WEEKDAYS]);
  const [checkInBy, setCheckInBy] = useState(editing?.checkInBy ?? "");
  const [checkOutFrom, setCheckOutFrom] = useState(editing?.checkOutFrom ?? "");
  const [reason, setReason] = useState(editing?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState<Record<string, ClassAfter[]> | null>(null);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter((p) => !q || p.name.toLowerCase().includes(q) || p.department.toLowerCase().includes(q));
  }, [people, search]);
  const nameOf = (uid: string) => people.find((p) => p.uid === uid)?.name ?? editing?.name ?? "";

  function toggle(uid: string) {
    setUids((u) => (u.includes(uid) ? u.filter((x) => x !== uid) : [...u, uid]));
  }

  async function save(confirmed: boolean) {
    setBusy(true);
    try {
      const payload = { from, to, weekdays, checkInBy: checkInBy || null, checkOutFrom: checkOutFrom || null, reason };
      if (!editing && checkOutFrom && !confirmed) {
        const dry = await fetch("/api/college/attendance/permissions", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, uids, dryRun: true }),
        });
        const d = (await dry.json()) as { classesAfter?: Record<string, ClassAfter[]>; error?: string };
        if (!dry.ok) throw new Error(d.error ?? "Unable to check the timetable.");
        if (d.classesAfter && Object.keys(d.classesAfter).length) { setWarnings(d.classesAfter); return; }
      }
      const res = editing
        ? await fetch(`/api/college/attendance/permissions/${editing.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "EDIT", ...payload, expectedUpdatedAt: editing.updatedAt }),
        })
        : await fetch("/api/college/attendance/permissions", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, uids }),
        });
      const d = (await res.json()) as { error?: string; rejudged?: { lateRemoved: number; lateAdded: number } };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the permission.");
      const r = d.rejudged;
      const extra = r && (r.lateRemoved || r.lateAdded)
        ? ` Late days re-checked: ${r.lateRemoved} no longer late${r.lateAdded ? `, ${r.lateAdded} now late` : ""}.` : "";
      toast({ title: `${editing ? "Permission saved." : "Permission given."}${extra}` });
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const valid = uids.length > 0 && from && to && weekdays.length > 0 && (checkInBy || checkOutFrom) && reason.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit Permission - ${editing.name}` : "Give Attendance Permission"}</DialogTitle>
          <DialogDescription>
            Check In By becomes their late cut-off (after it they are still Late). From Check Out From they can leave without an early
            reason, but classes after that time must still be adjusted.
            {settings ? ` College cut-off ${settings.lateAfter}${settings.endTime ? `, End Time ${settings.endTime}` : ""}.` : ""}
          </DialogDescription>
        </DialogHeader>

        {warnings ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>These classes run after {checkOutFrom}. Each must be adjusted to a colleague on the day, or the timetable changed.</span>
            </div>
            <ul className="space-y-2 text-sm">
              {Object.entries(warnings).map(([uid, list]) => (
                <li key={uid}>
                  <p className="font-medium">{nameOf(uid)}</p>
                  <p className="text-xs text-muted-foreground">
                    {list.map((c) => `${WEEKDAY_LABELS[c.weekday]} P${c.periodNumber} ${c.startTime}-${c.endTime} ${c.subjectName}`).join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setWarnings(null)}>Back</Button>
              <Button onClick={() => void save(true)} loading={busy}>Give Permission Anyway</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            {!editing && !preset && (
              <div className="space-y-1.5">
                <Label>People</Label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" placeholder="Search by name or department" value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="max-h-48 overflow-y-auto rounded-md border">
                  {shown.length === 0 ? (
                    <p className="p-3 text-sm text-muted-foreground">No one found.</p>
                  ) : shown.map((p) => (
                    <label key={p.uid} className="flex cursor-pointer items-center gap-2 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/50">
                      <Checkbox checked={uids.includes(p.uid)} onCheckedChange={() => toggle(p.uid)} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{ROLE_LABEL[p.role] ?? p.role} · {p.department}</span>
                    </label>
                  ))}
                </div>
                {uids.length > 0 && <p className="text-xs text-muted-foreground">{uids.length} selected</p>}
              </div>
            )}
            {(editing || preset) && <p className="text-sm font-medium">{nameOf(uids[0] ?? "")}</p>}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="perm-from">From</Label>
                <Input id="perm-from" type="date" value={from} min={editing && editing.from < (settings?.windowStart ?? "") ? undefined : settings?.windowStart} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="perm-to">To</Label>
                <Input id="perm-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">At most 6 months. Earlier days of this month (until the 25th) are judged again.</p>

            <div className="space-y-1.5">
              <Label>Days</Label>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((d) => (
                  <label key={d} className="flex items-center gap-1.5 text-sm">
                    <Checkbox checked={weekdays.includes(d)} onCheckedChange={() => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort()))} />
                    {WEEKDAY_LABELS[d]}
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="perm-in">Check In By</Label>
                <Input id="perm-in" type="time" value={checkInBy} onChange={(e) => setCheckInBy(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="perm-out">Check Out From</Label>
                <Input id="perm-out" type="time" value={checkOutFrom} onChange={(e) => setCheckOutFrom(e.target.value)} disabled={!settings?.endTime && !checkOutFrom} />
              </div>
            </div>
            {!settings?.endTime && <p className="-mt-2 text-xs text-muted-foreground">Check Out From needs the college End Time (Settings &gt; Attendance Timings).</p>}

            <div className="space-y-1.5">
              <Label htmlFor="perm-reason">Reason</Label>
              <Textarea id="perm-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: approved by the Vice Principal - small child" />
            </div>

            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={() => void save(false)} loading={busy} disabled={!valid}>{editing ? "Save" : "Give Permission"}</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
