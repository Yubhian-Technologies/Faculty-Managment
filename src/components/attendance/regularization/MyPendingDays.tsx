"use client";

import { SuspendedDayNotice } from "@/components/attendance/SuspendedDayNotice";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import type { AttendanceRegularization, RegularizationKind } from "@/types/attendanceRegularization";
import { KIND_LABEL, SendRegularizationDialog, askText, decisionText, type LeaveChoice } from "./RegularizationDialogs";

interface PendingDay { date: string; kind: RegularizationKind; checkIn?: string }

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Waiting for a Decision", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  RETURNED: { label: "Returned", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  DECIDED: { label: "Decided", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  WITHDRAWN: { label: "Withdrawn", cls: "bg-muted text-muted-foreground" },
};

// The person's own days with a missed punch (My Attendance pages): send a reason or a leave for each, see the decision.
// GET / POST /api/college/attendance/regularizations; nothing shows when there is nothing to put right.
export function MyPendingDays({ onChanged }: { onChanged?: () => void }) {
  return (
    <>
      <SuspendedDayNotice />
      <PendingDaysCard onChanged={onChanged} />
    </>
  );
}

function PendingDaysCard({ onChanged }: { onChanged?: () => void }) {
  const [pendingDays, setPendingDays] = useState<PendingDay[]>([]);
  const [rows, setRows] = useState<AttendanceRegularization[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveChoice[]>([]);
  const [windowInfo, setWindowInfo] = useState<{ from: string; to: string } | null>(null);
  const [sending, setSending] = useState<PendingDay | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/attendance/regularizations?view=mine", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ pendingDays?: PendingDay[]; rows?: AttendanceRegularization[]; leaveTypes?: LeaveChoice[]; window?: { from: string; to: string } | null } | null>)
      .then((d) => {
        if (cancelled || !d) return;
        setPendingDays(d.pendingDays ?? []);
        setRows(d.rows ?? []);
        setLeaveTypes(d.leaveTypes ?? []);
        setWindowInfo(d.window ?? null);
      })
      .catch(() => { /* the card just stays hidden */ });
    return () => { cancelled = true; };
  }, [reloadKey]);

  async function withdraw(r: AttendanceRegularization) {
    setBusyId(r.id);
    try {
      const res = await fetch(`/api/college/attendance/regularizations/${encodeURIComponent(r.id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "WITHDRAW" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: "Unable to withdraw.", description: json.error }); return; }
      toast({ title: "Withdrawn." });
      reload();
    } finally {
      setBusyId(null);
    }
  }

  const byDate = new Map(rows.map((r) => [r.date, r]));
  // Days still waiting (with or without something sent), then decided ones from the window.
  const waiting = pendingDays.map((d) => ({ day: d, request: byDate.get(d.date) }));
  const decided = rows.filter((r) => r.status === "DECIDED" && (!windowInfo || r.date >= windowInfo.from)).slice(0, 10);
  if (waiting.length === 0 && decided.length === 0) return null;
  const toSend = waiting.filter((w) => !w.request || w.request.status === "RETURNED" || w.request.status === "WITHDRAWN").length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Days Waiting for a Reason or Leave
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          A day you did not check in or check out is not marked Absent. Give a reason or apply a leave before the day’s cycle closes (26th to the 25th of the next month); your HOD (or the Principal, for an HOD) decides it. Until then it counts as Loss of Pay in payroll.
          {toSend > 0 ? ` ${toSend} day${toSend === 1 ? "" : "s"} to send.` : ""}
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {waiting.map(({ day, request }) => {
            const badge = request ? STATUS_BADGE[request.status] : null;
            const canSend = !request || request.status === "RETURNED" || request.status === "WITHDRAWN";
            return (
              <div key={day.date} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{dmy(day.date)} · {KIND_LABEL[day.kind]}{day.checkIn ? ` (in ${day.checkIn})` : ""}</p>
                  {request?.ask && request.status === "PENDING" && (
                    <p className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">{askText(request, leaveTypes)}: {request.ask.reason}</p>
                  )}
                  {request?.status === "RETURNED" && request.returnRemarks && (
                    <p className="text-xs text-red-700 dark:text-red-400 break-words [overflow-wrap:anywhere]">Returned: {request.returnRemarks}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {badge && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.label}</span>}
                  {request?.status === "PENDING" && (
                    <Button size="sm" variant="outline" disabled={busyId === request.id} onClick={() => void withdraw(request)}>Withdraw</Button>
                  )}
                  {canSend && <Button size="sm" onClick={() => setSending(day)}>Give Reason / Apply Leave</Button>}
                </div>
              </div>
            );
          })}
          {decided.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{dmy(r.date)} · {KIND_LABEL[r.kind]}</p>
                <p className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
                  {decisionText(r, leaveTypes)} - by {r.decision?.byName}{r.decision?.remarks ? `: ${r.decision.remarks}` : ""}
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE.DECIDED.cls}`}>{decisionText(r, leaveTypes)}</span>
            </div>
          ))}
        </div>
      </CardContent>
      <SendRegularizationDialog
        key={sending?.date ?? "none"}
        open={!!sending}
        onOpenChange={(o) => { if (!o) setSending(null); }}
        day={sending}
        leaveTypes={leaveTypes}
        onSent={() => { reload(); onChanged?.(); }}
      />
    </Card>
  );
}
