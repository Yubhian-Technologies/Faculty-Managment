"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { MAX_LATE_MARK_DAYS } from "@/lib/studentAttendance/lateMark";

// Settings: extra time to post student attendance after college hours (College Admin; others see it read-only).
export function AttendancePostingCard() {
  const [saved, setSaved] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lateSaved, setLateSaved] = useState<number | null>(null);
  const [lateValue, setLateValue] = useState("");
  const [canEditLate, setCanEditLate] = useState(false);
  const [lateBusy, setLateBusy] = useState(false);
  const [requireCheckIn, setRequireCheckIn] = useState<boolean | null>(null);
  const [checkInBusy, setCheckInBusy] = useState(false);

  useEffect(() => {
    fetch("/api/college/settings/attendance-posting")
      .then((r) => (r.ok ? r.json() : null) as Promise<{ extraMinutes: number; canEdit: boolean; lateMarkDays?: number; canEditLateMark?: boolean; requireCheckIn?: boolean } | null>)
      .then((d) => {
        if (!d) return;
        setSaved(d.extraMinutes); setValue(String(d.extraMinutes)); setCanEdit(d.canEdit);
        if (d.lateMarkDays != null) { setLateSaved(d.lateMarkDays); setLateValue(String(d.lateMarkDays)); }
        setCanEditLate(!!d.canEditLateMark);
        setRequireCheckIn(!!d.requireCheckIn);
      })
      .catch(() => undefined);
  }, []);

  const extraGate = useEditGate(value, setValue);
  const lateGate = useEditGate(lateValue, setLateValue);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/attendance-posting", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ extraMinutes: Number(value) }),
      });
      const d = (await res.json()) as { extraMinutes?: number; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the posting time.");
      setSaved(d.extraMinutes ?? Number(value));
      extraGate.done();
      toast({ title: "Attendance posting time saved." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function saveLate() {
    setLateBusy(true);
    try {
      const res = await fetch("/api/college/settings/attendance-posting", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lateMarkDays: Number(lateValue) }),
      });
      const d = (await res.json()) as { lateMarkDays?: number; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the late marking days.");
      setLateSaved(d.lateMarkDays ?? Number(lateValue));
      lateGate.done();
      toast({ title: "Late marking days saved." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setLateBusy(false);
    }
  }

  async function saveCheckIn(next: boolean) {
    setCheckInBusy(true);
    try {
      const res = await fetch("/api/college/settings/attendance-posting", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requireCheckIn: next }),
      });
      const d = (await res.json()) as { requireCheckIn?: boolean; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the check-in rule.");
      setRequireCheckIn(!!d.requireCheckIn);
      toast({ title: next ? "Check-in for classes turned on." : "Check-in for classes turned off." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setCheckInBusy(false);
    }
  }

  if (saved === null) return null;
  const ln = Number(lateValue);
  const lateValid = Number.isInteger(ln) && ln >= 0 && ln <= MAX_LATE_MARK_DAYS;
  const n = Number(value);
  const valid = Number.isInteger(n) && n >= 0 && n <= 240;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Attendance Posting After College Hours</CardTitle>
        <CardDescription>
          Faculty can post a period&apos;s student attendance until the college end time. Extra minutes added here let them post after it too -
          for example 30 minutes with a 4:30 PM end time allows posting until 5:00 PM. A period posted after its own end still shows as Late.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <EditableFields gate={extraGate} onSave={() => void save()} saving={busy} saveDisabled={!valid || n === saved} canEdit={canEdit} note={canEdit ? "" : "Set by the College Admin."}>
          <div className="space-y-1.5">
            <Label htmlFor="posting-extra">Extra Minutes</Label>
            <Input id="posting-extra" type="number" min={0} max={240} step={5} className="w-32" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
        </EditableFields>
      </CardContent>
      {lateSaved !== null && (
        <CardContent className="space-y-2 border-t pt-4">
          <p className="text-sm font-medium">Late Marking</p>
          <p className="text-sm text-muted-foreground">
            A faculty member who missed posting a class can still mark it with a reason, up to this many days back. It counts at once, and the HOD
            of the class&apos;s department is told and sees it on Attendance Completion. 0 turns late marking off.
          </p>
          <EditableFields gate={lateGate} onSave={() => void saveLate()} saving={lateBusy} saveDisabled={!lateValid || ln === lateSaved} canEdit={canEditLate} note={canEditLate ? "" : "Set by the Principal."}>
            <div className="space-y-1.5">
              <Label htmlFor="late-mark-days">Days Back</Label>
              <Input id="late-mark-days" type="number" min={0} max={MAX_LATE_MARK_DAYS} className="w-32" value={lateValue} onChange={(e) => setLateValue(e.target.value)} />
            </div>
          </EditableFields>
        </CardContent>
      )}
      {requireCheckIn !== null && (
        <CardContent className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium">Check-In for Classes</p>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${requireCheckIn ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground"}`}>
              {requireCheckIn ? "On" : "Off"}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            When on, faculty can mark their classes only after they check in for the day (or the HOD / Office marks them Present), and they
            can&apos;t check out until every class of the day that has started is marked. Classes on leave, under a permission or that ended
            before they checked in are not asked for. Changes reach everyone within a minute.
          </p>
          {canEditLate ? (
            <Button variant={requireCheckIn ? "outline" : "default"} onClick={() => void saveCheckIn(!requireCheckIn)} loading={checkInBusy}>
              {requireCheckIn ? "Turn Off" : "Turn On"}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Set by the Principal.</p>
          )}
        </CardContent>
      )}
    </Card>
  );
}
