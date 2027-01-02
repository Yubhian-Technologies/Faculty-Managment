"use client";

import { CountedSection } from "@/components/shared/CountedSection";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { LeaveBalanceNote, RequestHead, RequestRows, periodText } from "@/components/leave/RequestCardParts";
import { dmy } from "@/lib/utils";
import { LEAVE_TYPE_LABELS, type EffectiveLeaveCategory, type LeaveTypeCode } from "@/types/leave";

// HOD > Leave Approvals: the department's leaves still waiting on substitutes / handovers to accept. They reach the
// approval queue only once everyone has accepted, so this shows whose answer is holding each one up. Read only.

interface CoverLine { kind: string; assigneeName: string; status: string; periods: number; dates: string[] }
interface AwaitingRow {
  id: string; employeeName: string; department: string; leaveTypeCode: string; category?: EffectiveLeaveCategory;
  fromDate: string | null; toDate: string | null; totalDays?: number; cover: CoverLine[];
  requesterDesignation?: string; requesterMobileNo?: string; leaveBalance?: { remaining: number; entitled: number };
}

const STATUS_LABEL: Record<string, string> = { PENDING: "Waiting", ACCEPTED: "Accepted", DECLINED: "Declined", REJECTED: "Declined" };

export function AwaitingCoverCard({ category }: { category?: EffectiveLeaveCategory } = {}) {
  const [allRows, setRows] = useState<AwaitingRow[] | null>(null);
  // Under a Leave Approvals tab it lists only that tab's staff.
  const rows = allRows && category ? allRows.filter((r) => (r.category ?? "vacation") === category) : allRows;

  useEffect(() => {
    let live = true;
    fetch("/api/leave/applications?scope=awaiting-cover")
      .then((r) => (r.ok ? r.json() : { requests: [] }))
      .then((d) => { if (live) setRows(d.requests ?? []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);

  if (!rows || rows.length === 0) return null;

  return (
    <CountedSection title="Waiting for Substitutes" count={rows.length} description="These leaves come to you for approval once every substitute has accepted.">
        {rows.map((r) => {
          const waiting = r.cover.filter((c) => c.status === "PENDING").length;
          return (
            <div key={r.id} className="rounded-lg border p-3">
              <RequestHead name={r.employeeName} designation={r.requesterDesignation} department={r.department}>
                <Badge variant="secondary">{LEAVE_TYPE_LABELS[r.leaveTypeCode as LeaveTypeCode] ?? r.leaveTypeCode ?? "Other"}</Badge>
                <LeaveBalanceNote balance={r.leaveBalance} />
              </RequestHead>
              <RequestRows
                period={periodText(r)}
                mobileNo={r.requesterMobileNo}
                adjustment={<>
                  <p className="text-xs text-muted-foreground">{waiting} of {r.cover.length} still to answer</p>
                  <ul className="space-y-1">
                    {r.cover.map((c, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-2">
                        <Badge variant={c.status === "PENDING" ? "outline" : c.status === "ACCEPTED" ? "secondary" : "destructive"}>
                          {STATUS_LABEL[c.status] ?? c.status}
                        </Badge>
                        <span>{c.assigneeName || "Not named"}</span>
                        <span className="text-muted-foreground">
                          {c.kind}{c.periods ? ` · ${c.periods} period${c.periods === 1 ? "" : "s"}` : ""}
                          {c.dates.length ? ` · ${c.dates.map(dmy).join(", ")}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>}
              />
            </div>
          );
        })}
    </CountedSection>
  );
}
