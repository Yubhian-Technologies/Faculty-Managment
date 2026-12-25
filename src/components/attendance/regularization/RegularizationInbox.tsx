"use client";

import { useCallback, useEffect, useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import { DecideRegularizationDialog, KIND_LABEL, askText, type DecideTarget, type LeaveChoice } from "./RegularizationDialogs";

// Faculty Attendance > Regularizations (HOD, Principal / VP): the days faculty sent a reason or leave for, waiting
// for a decision. GET ?view=inbox; each row opens the Decide dialog (Present / Half Day / Leave / Loss of Pay, or Return).
export function RegularizationInbox() {
  const [rows, setRows] = useState<AttendanceRegularization[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<DecideTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => { setLoading(true); setReloadKey((k) => k + 1); }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/attendance/regularizations?view=inbox", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load"))) as Promise<{ rows?: AttendanceRegularization[]; leaveTypes?: LeaveChoice[] }>)
      .then((inbox) => {
        if (cancelled) return;
        setRows(inbox.rows ?? []);
        setLeaveTypes(inbox.leaveTypes ?? []);
        setFailed(false);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Inbox className="h-4 w-4 text-muted-foreground" />Regularizations</CardTitle>
          <p className="text-sm text-muted-foreground">
            Days a faculty member did not check in or check out, with the reason or leave they sent. Decide Present, Half Day, a leave or Loss of Pay. A day with nothing sent can be decided from the person&apos;s monthly attendance.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={reload} disabled={loading}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Refresh</Button>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="h-32 animate-pulse bg-muted/30" />
        ) : failed ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Unable to load the requests. Try again.</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing waiting for you.</p>
        ) : (
          <div className="divide-y">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{r.name} <span className="font-normal text-muted-foreground">· {r.department}</span></p>
                  <p className="text-xs text-muted-foreground">{dmy(r.date)} · {KIND_LABEL[r.kind]}{r.checkIn ? ` (in ${r.checkIn})` : ""} · {r.ask ? askText(r, leaveTypes) : "Nothing sent"}</p>
                  {r.ask?.reason && <p className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">{r.ask.reason}</p>}
                </div>
                <Button size="sm" onClick={() => setTarget({ id: r.id, name: r.name, date: r.date, kind: r.kind, checkIn: r.checkIn, request: r })}>Decide</Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      <DecideRegularizationDialog
        key={target?.id ?? "none"}
        open={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        target={target}
        leaveTypes={leaveTypes}
        onDone={reload}
      />
    </Card>
  );
}
