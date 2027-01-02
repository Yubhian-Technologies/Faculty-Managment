"use client";

import { CountedSection } from "@/components/shared/CountedSection";
import { useCallback, useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { RequestHead, RequestRows } from "@/components/leave/RequestCardParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import type { PermissionRequest } from "@/types/permission";
import type { EffectiveLeaveCategory } from "@/types/leave";
import { dmy } from "@/lib/utils";

// Late-attendance permissions waiting on THIS approver. A separate queue from
// the leave one because a permission is a separate record - it carries no
// balance, no coverage and no register entry, so folding it into the leave
// queue's per-request machinery would mean threading "not really a leave"
// through all of it. The route decides whose it shows (own department for an
// HOD, PENDING_PRINCIPAL for the Principal/VP), never one's own.
export function PermissionApprovalQueue({ category }: { category?: EffectiveLeaveCategory } = {}) {
  const [allRows, setRows] = useState<(PermissionRequest & { id: string; category?: EffectiveLeaveCategory })[]>([]);
  // Under a Leave Approvals tab it lists only that tab's staff.
  const rows = category ? allRows.filter((r) => (r.category ?? "vacation") === category) : allRows;
  const [isLoading, setIsLoading] = useState(true);
  const [actingId, setActingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/leave/permissions?scope=approvals");
      const data = (await res.json()) as { permissions?: (PermissionRequest & { id: string; category?: EffectiveLeaveCategory })[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load permission requests");
      setRows(data.permissions ?? []);
    } catch {
      // Non-fatal: the leave queue above still works, this section just stays empty.
      setRows([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => { await load(); })();
  }, [load]);

  async function decide(r: PermissionRequest & { id: string }, approve: boolean) {
    // A rejection has to say why - the requester only sees the outcome
    // otherwise, and the server requires it too.
    let note = "";
    if (!approve) {
      note = (window.prompt("Reason for rejecting this permission request?") ?? "").trim();
      if (!note) return;
    }
    setActingId(r.id);
    try {
      const res = await fetch(`/api/leave/permissions/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: approve ? "APPROVE" : "REJECT", note }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: data.error ?? "Failed" });
        return;
      }
      toast({ variant: "success", title: approve ? "Permission approved" : "Permission rejected" });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Network error try again" });
    } finally {
      setActingId(null);
    }
  }

  // Nothing pending is the normal state - stay out of the way rather than
  // showing an empty card under the leave queue.
  if (isLoading || rows.length === 0) return null;

  return (
    <CountedSection title="Permission Requests" count={rows.length}>
      {rows.map((r) => (
        <Card key={r.id}>
          <CardContent className="p-4 space-y-3">
            <div>
              <RequestHead name={r.employeeName} designation={r.requesterDesignation} department={r.department}>
                <Badge variant="secondary">Permission</Badge>
              </RequestHead>
              <RequestRows periodLabel="Time of Permission" period={`${dmy(r.date)} · ${r.fromTime}-${r.toTime} (${r.minutes} min)`} mobileNo={r.requesterMobileNo} />
              <p className="mt-1.5 text-xs text-muted-foreground">{r.reason}</p>
            </div>
            {r.unitRoute ? (
              // A Functional Unit member's permission: the unit head decides it; the HOD only views it.
              <Badge variant="outline">With Unit Head · {r.unitRoute.approverUnitName} ({r.unitRoute.headName})</Badge>
            ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" disabled={actingId === r.id} onClick={() => void decide(r, false)}>
                <X className="h-4 w-4 mr-1" /> Reject
              </Button>
              <Button size="sm" disabled={actingId === r.id} onClick={() => void decide(r, true)}>
                <Check className="h-4 w-4 mr-1" /> Approve
              </Button>
            </div>
            )}
          </CardContent>
        </Card>
      ))}
    </CountedSection>
  );
}
