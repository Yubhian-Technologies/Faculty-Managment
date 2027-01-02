"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { dmy } from "@/lib/utils";
import { WEEKDAYS, WEEKDAY_LABELS, addDays, weekdaysLabel, type AttendancePermission } from "@/lib/attendance/attendancePermission";

export interface PermissionPerson { uid: string; name: string; department: string; role: string }
export interface PermissionSettings { lateAfter: string; endTime: string | null; today: string; windowStart: string; timingsOf?: "UNIT" }
type ClassAfter = { weekday: number; periodNumber: number; startTime: string; endTime: string; subjectName: string };

// Handles four flows in one form:
//   - "GIVE": HOD / Principal gives a permission to someone directly.
//   - "REQUEST": faculty / HOD requests an attendance permission for themselves (no backdates).
//   - "MODIFY_APPROVE": HOD / Principal modifies a pending request's dates / days / times and clicks Done to accept.
//   - "EDIT": HOD / Principal edits an already-active permission.
type DialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: "GIVE" | "REQUEST" | "MODIFY_APPROVE" | "EDIT";
  settings?: PermissionSettings | null;
  editing?: (AttendancePermission & { canEdit?: boolean }) | null;
  onSaved: () => void;
  /** A Functional Unit head's view: the settings and people come from that unit. */
  unitId?: string;
};

export function PermissionDialog(props: DialogProps) {
  const { open, settings: given, unitId } = props;
  const [loaded, setLoaded] = useState<PermissionSettings | null>(null);
  const settings = given ?? loaded;
  useEffect(() => {
    if (!open || given || loaded) return;
    let cancelled = false;
    fetch(`/api/college/attendance/permissions?settings=1${unitId ? `&unit=${encodeURIComponent(unitId)}` : ""}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ settings?: PermissionSettings } | null>)
      .then((d) => { if (!cancelled && d?.settings) setLoaded(d.settings); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, given, loaded, unitId]);
  const key = `${open}-${props.mode}-${props.editing?.id ?? ""}-${settings?.today ?? ""}`;
  return <PermissionForm key={key} {...props} settings={settings} />;
}

function PermissionForm({ open, onOpenChange, mode, settings, editing, onSaved, unitId }: DialogProps) {
  const start = settings?.today ?? "";
  const [from, setFrom] = useState(editing?.from ?? start);
  const [to, setTo] = useState(editing?.to ?? (start ? addDays(start, 29) : ""));
  const [weekdays, setWeekdays] = useState<number[]>(editing?.weekdays ?? [...WEEKDAYS]);
  const [checkInBy, setCheckInBy] = useState(editing?.checkInBy ?? "");
  const [checkOutFrom, setCheckOutFrom] = useState(editing?.checkOutFrom ?? "");
  const [reason, setReason] = useState(editing?.reason ?? "");
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState<ClassAfter[] | null>(null);

  const isRequest = mode === "REQUEST";
  const isGive = mode === "GIVE";
  const [personUid, setPersonUid] = useState("");
  const [people, setPeople] = useState<PermissionPerson[] | null>(null);
  useEffect(() => {
    if (!open || !isGive) return;
    let cancelled = false;
    fetch(`/api/college/attendance/permissions?people=1${unitId ? `&unit=${encodeURIComponent(unitId)}` : ""}`, { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json()) as { people?: PermissionPerson[]; error?: string };
        if (!r.ok) throw new Error(d.error ?? "Unable to load the faculty list.");
        if (!cancelled) setPeople(d.people ?? []);
      })
      .catch((e: unknown) => { if (!cancelled) { setPeople([]); toast({ variant: "destructive", title: (e as Error).message }); } });
    return () => { cancelled = true; };
  }, [open, isGive, unitId]);
  const isModifyApprove = mode === "MODIFY_APPROVE";
  const minFrom = isRequest
    ? settings?.today
    : editing && editing.from < (settings?.windowStart ?? "")
      ? undefined
      : settings?.windowStart;

  async function save(confirmed: boolean) {
    setBusy(true);
    try {
      const payload = {
        ...(isGive ? { uid: personUid } : {}),
        from,
        to,
        weekdays,
        checkInBy: checkInBy || null,
        checkOutFrom: checkOutFrom || null,
        ...(isModifyApprove ? { decisionNote: decisionNote.trim() || undefined } : { reason }),
      };

      const creating = isRequest || isGive;
      if ((creating || isModifyApprove) && checkOutFrom && !confirmed) {
        const dryUrl = creating ? "/api/college/attendance/permissions" : `/api/college/attendance/permissions/${editing!.id}`;
        const dryBody = creating
          ? { ...payload, dryRun: true }
          : { action: "MODIFY_AND_APPROVE", ...payload, expectedUpdatedAt: editing!.updatedAt, dryRun: true };
        const dry = await fetch(dryUrl, {
          method: creating ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(dryBody),
        });
        const d = (await dry.json()) as { classesAfter?: Record<string, ClassAfter[]>; error?: string };
        if (!dry.ok) throw new Error(d.error ?? "Unable to check the timetable.");
        const list = d.classesAfter ? Object.values(d.classesAfter).flat() : [];
        if (list.length > 0) {
          setWarnings(list);
          return;
        }
      }

      const res = creating
        ? await fetch("/api/college/attendance/permissions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        : await fetch(`/api/college/attendance/permissions/${editing!.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: isModifyApprove ? "MODIFY_AND_APPROVE" : "EDIT",
            ...payload,
            expectedUpdatedAt: editing!.updatedAt,
          }),
        });
      const d = (await res.json()) as { error?: string; rejudged?: { lateRemoved: number; lateAdded: number } };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the permission.");
      const r = d.rejudged;
      const extra = r && (r.lateRemoved || r.lateAdded)
        ? ` Late days re-checked: ${r.lateRemoved} no longer late${r.lateAdded ? `, ${r.lateAdded} now late` : ""}.` : "";
      const title = isGive
        ? `Permission given.${extra}`
        : isRequest
        ? "Permission request sent."
        : isModifyApprove
          ? `Permission modified & accepted.${extra}`
          : `Permission saved.${extra}`;
      toast({ title });
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const valid = Boolean(from && to && weekdays.length > 0 && (checkInBy || checkOutFrom) && (isModifyApprove || reason.trim()) && (!isGive || personUid));

  const title = isGive
    ? "Give Attendance Permission"
    : isRequest
    ? "Request Attendance Permission"
    : isModifyApprove
      ? `Modify & Accept - ${editing?.name ?? ""}`
      : `Edit Permission - ${editing?.name ?? ""}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Check In By becomes {isRequest ? "your" : "their"} late cut-off (after it {isRequest ? "you" : "they"} are still Late). From Check Out From {isRequest ? "you" : "they"} can leave without an early
            reason, but classes after that time must still be adjusted.
            {settings ? ` ${settings.timingsOf === "UNIT" ? "Unit" : "College"} cut-off ${settings.lateAfter}${settings.endTime ? `, End Time ${settings.endTime}` : ""}.` : ""}
          </DialogDescription>
        </DialogHeader>

        {warnings ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>These classes run after {checkOutFrom}. Each must be adjusted to a colleague on the day, or the timetable changed.</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {warnings.map((c) => `${WEEKDAY_LABELS[c.weekday]} P${c.periodNumber} ${c.startTime}-${c.endTime} ${c.subjectName}`).join(" · ")}
            </p>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setWarnings(null)}>Back</Button>
              <Button onClick={() => void save(true)} loading={busy}>
                {isGive ? "Give Permission Anyway" : isRequest ? "Send Request Anyway" : "Done"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            {isGive && (
              <div className="space-y-1.5">
                <Label>Faculty</Label>
                <PersonSearchSelect value={personUid} placeholder={people ? "Select a faculty member" : "Loading…"}
                  options={(people ?? []).map((p) => ({ value: p.uid, label: p.name, hint: p.department }))}
                  onValueChange={(v) => setPersonUid(v)} />
              </div>
            )}
            {editing && (
              <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
                <p className="font-medium">{editing.name} <span className="text-xs font-normal text-muted-foreground">· {editing.department}</span></p>
                {isModifyApprove && (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Requested: {dmy(editing.from)} to {dmy(editing.to)} · {weekdaysLabel(editing.weekdays)}
                      {editing.checkInBy ? ` · Check in by ${editing.checkInBy}` : ""}
                      {editing.checkOutFrom ? ` · Check out from ${editing.checkOutFrom}` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">Reason: {editing.reason}</p>
                  </>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="perm-from">From</Label>
                <Input id="perm-from" type="date" value={from} max={to || undefined} min={minFrom} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="perm-to">To</Label>
                <Input id="perm-to" type="date" value={to} min={from || minFrom} onChange={(e) => setTo(e.target.value)} />
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              {isRequest
                ? "At most 6 months. No backdates allowed (today or future dates only)."
                : "At most 6 months. Earlier days of the current correction cycle are judged again."}
            </p>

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

            {isModifyApprove ? (
              <div className="space-y-1.5">
                <Label htmlFor="perm-note">Note (optional)</Label>
                <Textarea id="perm-note" rows={2} maxLength={500} value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} placeholder="Optional note explaining the updated date range or timings" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="perm-reason">Reason</Label>
                <Textarea id="perm-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: dropping child to school, medical therapy, etc." />
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={() => void save(false)} loading={busy} disabled={!valid}>
                {isGive ? "Give Permission" : isRequest ? "Send Request" : isModifyApprove ? "Done" : "Save"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
