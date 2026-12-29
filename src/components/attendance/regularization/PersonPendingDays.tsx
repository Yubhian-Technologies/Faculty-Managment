"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import type { AttendanceRegularization, RegularizationKind } from "@/types/attendanceRegularization";
import { DecideRegularizationDialog, KIND_LABEL, askText, type DecideTarget, type LeaveChoice } from "./RegularizationDialogs";

interface PendingDay { date: string; kind: RegularizationKind; checkIn?: string }

// One person's days waiting for a decision, on their monthly attendance page - shown only to someone who decides them
// (GET ?view=person&uid= answers canDecide). A day nothing was sent for can be decided here directly.
export function PersonPendingDays({ uid, name, onDecided }: { uid: string; name: string; onDecided?: () => void }) {
  const [days, setDays] = useState<PendingDay[]>([]);
  const [rows, setRows] = useState<AttendanceRegularization[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveChoice[]>([]);
  const [target, setTarget] = useState<DecideTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/college/attendance/regularizations?view=person&uid=${encodeURIComponent(uid)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ pendingDays?: PendingDay[]; rows?: AttendanceRegularization[]; leaveTypes?: LeaveChoice[]; canDecide?: boolean } | null>)
      .then((d) => {
        if (cancelled || !d) return;
        setDays(d.canDecide ? d.pendingDays ?? [] : []);
        setRows(d.rows ?? []);
        setLeaveTypes(d.leaveTypes ?? []);
      })
      .catch(() => { /* hidden */ });
    return () => { cancelled = true; };
  }, [uid, reloadKey]);

  if (days.length === 0) return null;
  const byDate = new Map(rows.map((r) => [r.date, r]));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-amber-600" />Days Waiting for Your Decision</CardTitle>
        <p className="text-sm text-muted-foreground">Missed check-ins / check-outs in the correction window. They count as Loss of Pay in payroll until decided.</p>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {days.map((d) => {
            const r = byDate.get(d.date);
            const sent = r && r.status === "PENDING" ? r : undefined;
            return (
              <div key={d.date} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{dmy(d.date)} · {KIND_LABEL[d.kind]}{d.checkIn ? ` (in ${d.checkIn})` : ""}</p>
                  <p className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
                    {sent?.ask ? `${askText(sent, leaveTypes)}: ${sent.ask.reason}` : r?.status === "RETURNED" ? "Returned - waiting for the faculty member" : "Nothing sent yet"}
                  </p>
                </div>
                <Button size="sm" onClick={() => setTarget({ id: `${uid}_${d.date}`, name, date: d.date, kind: d.kind, checkIn: d.checkIn, request: sent })}>Decide</Button>
              </div>
            );
          })}
        </div>
      </CardContent>
      <DecideRegularizationDialog
        key={target?.id ?? "none"}
        open={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        target={target}
        leaveTypes={leaveTypes}
        onDone={() => { reload(); onDecided?.(); }}
      />
    </Card>
  );
}
