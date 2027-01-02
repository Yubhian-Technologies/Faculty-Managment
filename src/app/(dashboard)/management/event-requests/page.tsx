"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { RequestCard } from "@/components/eventRequests/RequestCard";
import { toast } from "@/hooks/useToast";
import type { EventRequest } from "@/lib/eventRequests/types";

// Management > Event Requests: requests routed to Management (a Principal's own, as with their leave), every college.

type Row = EventRequest & { collegeName: string };
async function call<T>(init?: RequestInit, query = ""): Promise<T> {
  const res = await fetch(`/api/management/event-requests${query}`, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

export default function ManagementEventRequestsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["management-event-requests", tab], queryFn: async () => (await call<{ requests: Row[] }>(undefined, tab === "all" ? "?view=all" : "")).requests, staleTime: 15_000 });
  // The count on "To Approve" shows on both tabs: the same query (and cache) as that tab.
  const { data: toApprove } = useQuery({ queryKey: ["management-event-requests", "pending"], queryFn: async () => (await call<{ requests: Row[] }>()).requests, staleTime: 15_000 });
  const [pending, setPending] = useState<{ r: Row; action: "APPROVE" | "REJECT" } | null>(null);
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);

  async function confirm() {
    if (!pending) return;
    if (pending.action === "REJECT" && !remark.trim()) { toast({ variant: "destructive", title: "Give a reason for rejecting." }); return; }
    setSaving(true);
    try {
      await call({ method: "PATCH", body: JSON.stringify({ collegeId: pending.r.collegeId, id: pending.r.id, action: pending.action, remark: remark.trim() || undefined }) });
      toast({ variant: "success", title: pending.action === "APPROVE" ? "Request approved." : "Request rejected." });
      setPending(null); setRemark("");
      void qc.invalidateQueries({ queryKey: ["management-event-requests"] });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the request" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Event Requests" description="Event requests routed to Management." />
      <SegmentedTabs value={tab} onChange={(k) => setTab(k as "pending" | "all")} options={[{ key: "pending", label: toApprove?.length ? `To Approve (${toApprove.length})` : "To Approve" }, { key: "all", label: "All Requests" }]} />
      <p className="text-sm text-muted-foreground">{tab === "pending" ? "Requests you need to approve or reject." : "Every request you oversee, at any stage."}</p>
      {isLoading ? <div className="h-32 animate-pulse rounded-xl border bg-muted/40" aria-busy="true" />
        : isError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center" role="alert">
            <p className="text-sm font-medium text-red-800">Unable to load requests.</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : !data?.length ? (
          <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center" role="status">
            <CalendarCheck className="mx-auto mb-2 h-10 w-10 text-muted-foreground/60" aria-hidden />
            <p className="text-sm font-medium">{tab === "pending" ? "Nothing is waiting for your decision." : "No requests yet."}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {data.map((r) => (
              <div key={`${r.collegeId}/${r.id}`} className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{r.collegeName}</p>
                <RequestCard request={r} viewerUid="" canDecide={tab === "pending"} onChanged={() => void refetch()}
                  onDecide={(_, action) => { setRemark(""); setPending({ r, action }); }} onWithdraw={() => undefined} onEdit={() => undefined} onDelete={() => undefined} />
              </div>
            ))}
          </div>
        )}
      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.action === "REJECT" ? "Reject Request" : "Approve Request"}</DialogTitle>
            <DialogDescription>{pending?.r.payload.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>{pending?.action === "REJECT" ? "Reason" : "Remarks (optional)"}</Label>
            <Textarea rows={3} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void confirm()} loading={saving} variant={pending?.action === "REJECT" ? "destructive" : "default"}>{pending?.action === "REJECT" ? "Reject" : "Approve"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
