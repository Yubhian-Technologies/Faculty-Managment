"use client";

import { useCallback, useEffect, useState } from "react";
import { CountedSection } from "@/components/shared/CountedSection";
import { AdjustCoverageDialog } from "@/components/leave/AdjustCoverageDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate, dmy } from "@/lib/utils";
import { COVER_STATUS_LABELS } from "@/lib/leave/needsCoverLabels";
import { LEAVE_TYPE_LABELS, type LeaveRequest, type LeaveTypeCode } from "@/types/leave";

// Leave Approvals (HOD, Principal / Vice Principal) and Leave History (College Office): leaves with a class that has no
// substitute - e.g. a class that came back after a semester date was extended. Only classes with nobody named (or
// waiting to accept) are listed. "Assign Cover" (HOD / Principal / Vice Principal, on an approved leave or one waiting
// for the HOD) opens the existing Adjust Coverage step; nothing changes until the substitute accepts. Every other row,
// and everything the College Office sees, is view only with its current approval status.

interface Row {
  id: string; employeeName: string; department: string; leaveTypeCode: string; status: string; assignable: boolean;
  fromDate: string; toDate: string; periods: { date: string; periodNumber: number; subjectName: string; sectionName?: string }[];
}

function CoverRow({ r, onAssign }: { r: Row; onAssign?: (r: Row) => void }) {
  const from = formatDate(r.fromDate);
  const to = formatDate(r.toDate);
  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-medium">{r.employeeName}</span>
          <span className="text-sm text-muted-foreground"> · {r.department}</span>
        </div>
        <div className="text-sm text-muted-foreground">
          {LEAVE_TYPE_LABELS[r.leaveTypeCode as LeaveTypeCode] ?? (r.leaveTypeCode || "Other")} · {from === to ? from : `${from} to ${to}`}
        </div>
      </div>
      <div className="mt-1"><Badge variant="outline">{COVER_STATUS_LABELS[r.status] ?? r.status}</Badge></div>
      <ul className="mt-2 space-y-1">
        {r.periods.map((p) => (
          <li key={`${p.date}|${p.periodNumber}|${p.subjectName}`} className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="destructive">Needs Cover</Badge>
            <span>{dmy(p.date)} · Period {p.periodNumber}</span>
            <span className="text-muted-foreground">{p.subjectName}{p.sectionName ? ` · ${p.sectionName}` : ""}</span>
          </li>
        ))}
      </ul>
      {onAssign && (
        <div className="mt-2">
          <Button type="button" size="sm" variant="outline" onClick={() => onAssign(r)}>Assign Cover</Button>
        </div>
      )}
    </div>
  );
}

export function NeedsCoverCard() {
  const [data, setData] = useState<{ canAssign: boolean; requests: Row[] } | null>(null);
  const [target, setTarget] = useState<LeaveRequest | null>(null);

  const load = useCallback(() => {
    fetch("/api/leave/needs-cover")
      .then((r) => (r.ok ? r.json() : { canAssign: false, requests: [] }))
      .then((d) => setData({ canAssign: !!d.canAssign, requests: d.requests ?? [] }))
      .catch(() => setData({ canAssign: false, requests: [] }));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data || data.requests.length === 0) return null;
  const canAssign = data.canAssign;
  const toAssign = data.requests.filter((r) => r.assignable);
  const viewOnly = data.requests.filter((r) => !r.assignable);
  const assign = (r: Row) => setTarget({ id: r.id, employeeName: r.employeeName, fromDate: r.fromDate, toDate: r.toDate } as unknown as LeaveRequest);

  return (
    <>
      {toAssign.length > 0 && (
        <CountedSection title="Needs Cover" count={toAssign.length} description="These leaves have classes with no substitute yet. Assign cover; the substitute must accept before it takes effect.">
          {toAssign.map((r) => <CoverRow key={r.id} r={r} onAssign={canAssign ? assign : undefined} />)}
        </CountedSection>
      )}
      {viewOnly.length > 0 && (
        <CountedSection
          title={canAssign ? "Needs Cover - With Other Approvers (View Only)" : "Needs Cover (View Only)"}
          count={viewOnly.length}
          description="These leaves have classes with no substitute yet, but cover can be assigned only once the leave is approved or waiting for the HOD. The status shows who decides next."
        >
          {viewOnly.map((r) => <CoverRow key={r.id} r={r} />)}
        </CountedSection>
      )}
      {canAssign && <AdjustCoverageDialog request={target} onOpenChange={(open) => { if (!open) setTarget(null); }} onUpdated={() => load()} />}
    </>
  );
}
