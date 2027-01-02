"use client";

import { useCallback, useEffect, useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { EmptyState } from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/shared/ErrorState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import { DecideRegularizationDialog, KIND_LABEL, askText, type DecideTarget, type LeaveChoice } from "./RegularizationDialogs";

// Regularizations: the days a person did not check in / out and sent a reason or leave for (also the reasons given at
// check-in), waiting for a decision. HOD, Principal / VP, College Office: GET attendance/regularizations?view=inbox;
// a unit head (`unit` given, null = every unit they decide for): GET functional-units/regularizations, the members
// being in any college of the campus; the head of an office unit (`officeUnit`): GET office-units/attendance/regularizations.
// Each row opens the Decide dialog (Present / Half Day / Leave / Loss of Pay, or Return).
type Row = AttendanceRegularization & { collegeId?: string; collegeName?: string };

export function RegularizationInbox({ unit, officeUnit }: { unit?: string | null; officeUnit?: boolean } = {}) {
  const forUnit = unit !== undefined;
  const [rows, setRows] = useState<Row[]>([]);
  const [leaveTypesByCollege, setLeaveTypesByCollege] = useState<Record<string, LeaveChoice[]>>({});
  const [leaveTypes, setLeaveTypes] = useState<LeaveChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<DecideTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => { setLoading(true); setReloadKey((k) => k + 1); }, []);

  useEffect(() => {
    let cancelled = false;
    const url = officeUnit
      ? "/api/college/office-units/attendance/regularizations"
      : forUnit
        ? `/api/college/functional-units/regularizations${unit ? `?unit=${encodeURIComponent(unit)}` : ""}`
        : "/api/college/attendance/regularizations?view=inbox";
    fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load"))) as Promise<{ rows?: Row[]; leaveTypes?: LeaveChoice[] | Record<string, LeaveChoice[]> }>)
      .then((inbox) => {
        if (cancelled) return;
        setRows(inbox.rows ?? []);
        if (Array.isArray(inbox.leaveTypes)) setLeaveTypes(inbox.leaveTypes);
        else setLeaveTypesByCollege(inbox.leaveTypes ?? {});
        setFailed(false);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadKey, forUnit, unit, officeUnit]);
  const typesOf = (r: Row | undefined) => (r?.collegeId ? leaveTypesByCollege[r.collegeId] ?? [] : leaveTypes);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Inbox className="h-4 w-4 text-muted-foreground" />Regularizations</CardTitle>
          <p className="text-sm text-muted-foreground">
            Days with missing check-in/check-out, reasons given, or leave requests. Mark as Present, Half Day, Leave or LOP.{forUnit || officeUnit ? "" : " If no reason is given, refer to the monthly attendance record."}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={reload} disabled={loading}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Refresh</Button>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="h-32 animate-pulse bg-muted/30" />
        ) : failed ? (
          <ErrorState title="Unable to load the requests." onRetry={reload} />
        ) : rows.length === 0 ? (
          <EmptyState art="done" title="Nothing waiting for you." description="Missed check-ins and check-outs to decide appear here." />
        ) : (
          <div className="divide-y">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{r.name} <span className="font-normal text-muted-foreground">· {r.department}{r.collegeName ? ` · ${r.collegeName}` : ""}{r.unitRoute && r.unitRoute.unitName !== r.department ? ` · ${r.unitRoute.unitName}` : ""}</span></p>
                  <p className="text-xs text-muted-foreground">{dmy(r.date)} · {KIND_LABEL[r.kind]}{r.checkIn ? ` (in ${r.checkIn})` : ""} · {r.ask ? askText(r, typesOf(r)) : "Nothing sent"}{r.via === "CHECK_IN" || r.via === "FORGOT_CHECK_OUT" ? " (at check-in)" : ""}</p>
                  {r.ask?.reason && <p className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">{r.ask.reason}</p>}
                </div>
                <Button size="sm" onClick={() => setTarget({ id: r.id, name: r.name, date: r.date, kind: r.kind, checkIn: r.checkIn, request: r,
                  ...(officeUnit ? { actionUrl: `/api/college/office-units/attendance/regularizations/${encodeURIComponent(r.id)}` }
                    : r.collegeId ? { actionUrl: `/api/college/functional-units/regularizations/${encodeURIComponent(r.collegeId)}/${encodeURIComponent(r.id)}` } : {}) })}>Review</Button>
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
        leaveTypes={typesOf(target?.request as Row | undefined)}
        onDone={reload}
      />
    </Card>
  );
}
