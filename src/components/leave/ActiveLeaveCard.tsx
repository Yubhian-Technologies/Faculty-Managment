"use client";

// Dashboard card: one's own leave that is still waiting, approved and coming up, or owing a document.
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuthStore } from "@/store/authStore";
import { awaitingApprovalText } from "@/lib/leave/approvalWaiting";
import { todayISODate } from "@/lib/leave/dayCounter";
import { isActiveLeave } from "@/lib/leave/requestViews";
import { formatDate } from "@/lib/utils";
import { LEAVE_REQUEST_STATUS_LABELS, LEAVE_TYPE_LABELS, type LeaveRequest } from "@/types/leave";

const SHOWN = 3;

export function ActiveLeaveCard({ href }: { href: string }) {
  const uid = useAuthStore((s) => s.user?.uid) ?? "";
  const q = useQuery({
    queryKey: ["active-leave", uid],
    queryFn: async () => {
      const res = await fetch("/api/leave/applications");
      if (!res.ok) throw new Error(String(res.status));
      return ((await res.json()) as { requests?: LeaveRequest[] }).requests ?? [];
    },
    enabled: !!uid,
    staleTime: 60_000,
    retry: 0,
  });
  const today = todayISODate();
  const active = (q.data ?? []).filter((r) => isActiveLeave(r, today));

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Active Leave Requests{active.length ? ` (${active.length})` : ""}</h2>
          <Button asChild size="sm" variant="outline" className="min-h-10"><Link href={href}>View All</Link></Button>
        </div>
        {q.isLoading ? (
          <div className="h-12 animate-shimmer rounded-md bg-muted" />
        ) : q.isError ? (
          <p className="text-sm text-destructive">Unable to load your leave requests. Open My Leave to try again.</p>
        ) : active.length === 0 ? (
          <p className="text-sm text-muted-foreground">No pending or upcoming leave.</p>
        ) : (
          <ul className="divide-y">
            {active.slice(0, SHOWN).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {r.isOtherRequest && !r.leaveTypeCode ? "Other" : LEAVE_TYPE_LABELS[r.leaveTypeCode!] ?? r.leaveTypeCode}
                    <span className="font-normal text-muted-foreground"> · {r.totalDays} day{r.totalDays === 1 ? "" : "s"}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{formatDate(r.fromDate)} to {formatDate(r.toDate)}</p>
                  <p className="text-xs text-muted-foreground">{awaitingApprovalText(r.status, r.fromDate, r.unitRoute, r.approverStages, undefined, r.approverPost, r)}</p>
                </div>
                <Badge variant={r.status === "APPROVED" ? "approved" : "pending"}>{LEAVE_REQUEST_STATUS_LABELS[r.status]}</Badge>
              </li>
            ))}
          </ul>
        )}
        {active.length > SHOWN && <p className="text-xs text-muted-foreground">{active.length - SHOWN} more under My Leave.</p>}
      </CardContent>
    </Card>
  );
}
