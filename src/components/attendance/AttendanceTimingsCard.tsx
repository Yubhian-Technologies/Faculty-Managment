"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { formatTime12h } from "@/lib/utils";
import { SelfCheckInMethodSection } from "@/components/attendance/SelfCheckInMethodSection";
import { lateAfterOf, MAX_GRACE_MINUTES } from "@/lib/attendance/attendanceTimings";

// Principal / VP / College Office: the college's start time and grace minutes for faculty and staff self check-in.
// A check-in after start + grace is Late (a reason is asked for). Saved per college;
// each day keeps the cut-off it was recorded with (api/college/settings/attendance-timings).
export function AttendanceTimingsCard() {
  const [startTime, setStartTime] = useState("09:00");
  const [grace, setGrace] = useState("5");
  const [endTime, setEndTime] = useState("");
  const [meta, setMeta] = useState<{ isDefault: boolean; updatedAt: string | null; updatedByName: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/college/settings/attendance-timings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { timings: { startTime: string; graceMinutes: number; endTime?: string }; isDefault: boolean; updatedAt: string | null; updatedByName: string | null } | null) => {
        if (!d) return;
        setStartTime(d.timings.startTime);
        setGrace(String(d.timings.graceMinutes));
        setEndTime(d.timings.endTime ?? "");
        setMeta({ isDefault: d.isDefault, updatedAt: d.updatedAt, updatedByName: d.updatedByName });
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load the attendance timings." }));
  }, []);

  const gate = useEditGate({ startTime, grace, endTime }, (v) => { setStartTime(v.startTime); setGrace(v.grace); setEndTime(v.endTime); });
  const graceNum = Number(grace);
  const endValid = !endTime || (/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) && endTime > startTime);
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) && Number.isInteger(graceNum) && graceNum >= 0 && graceNum <= MAX_GRACE_MINUTES && endValid;
  const cutoff = valid ? lateAfterOf({ startTime, graceMinutes: graceNum }) : null;

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/attendance-timings", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startTime, graceMinutes: graceNum, ...(endTime ? { endTime } : {}) }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the attendance timings." }); return; }
      toast({ variant: "success", title: "Attendance timings saved." });
      gate.done();
      setMeta({ isDefault: false, updatedAt: new Date().toISOString(), updatedByName: null });
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Clock className="h-4 w-4" />Attendance Timings</CardTitle>
        <CardDescription>
          Sets the time by which faculty and staff are expected to check in. Anyone checking in after the start time and grace period is marked Late and asked to give a reason. The College Office decides whether late check-ins deduct CL.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <EditableFields gate={gate} onSave={() => void save()} saving={busy} saveDisabled={!valid} canEdit={meta !== null}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="att-start">Check-In Time</Label>
            <Input id="att-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-grace">Grace Minutes</Label>
            <Input id="att-grace" type="number" min={0} max={MAX_GRACE_MINUTES} value={grace} onChange={(e) => setGrace(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-end">Check-Out Time</Label>
            <Input id="att-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              {endTime
                ? endValid ? <>A check-out before {formatTime12h(endTime)} will be marked as Early Exit, and a reason must be given. Faculty with pending classes must adjust them or get permission before leaving.</> : <span className="text-destructive">The end time must be after the start time.</span>
                : "Not set: no early check-out rule."}
            </p>
          </div>
        </div>
        <p className="text-sm">
          {cutoff ? <>A check-in after <strong>{cutoff}</strong> is Late; {cutoff} itself is on time.</> : <span className="text-destructive">Enter a start time and grace minutes from 0 to {MAX_GRACE_MINUTES}.</span>}
        </p>
        <p className="text-xs text-muted-foreground">
          {meta?.isDefault ? "Not set yet: the standard 09:00 with 5 minutes' grace applies." : meta?.updatedAt ? `Last changed ${new Date(meta.updatedAt).toLocaleString("en-IN")}${meta.updatedByName ? ` by ${meta.updatedByName}` : ""}.` : ""}
          {" "}A change applies to check-ins from now on (within a minute); days already recorded keep the time they were recorded with.
        </p>
        </EditableFields>
        <SelfCheckInMethodSection />
      </CardContent>
    </Card>
  );
}
