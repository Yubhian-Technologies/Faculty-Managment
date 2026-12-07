"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import type { EventRequest } from "@/lib/eventRequests/types";
import { actOnRequest, deleteRequest, listRequests, type ListView } from "./api";
import { EventRequestForm } from "./EventRequestForm";
import { RequestCard } from "./RequestCard";

// One workspace, composed per role:
//   faculty   - raise a request, follow it, then add the plan and the report
//   approver  - HOD / Principal / Accounts: what waits for my decision, and everything I oversee
// Accounts works across a location, so it passes the college it picked as `collegeId`.

type Pending = { request: EventRequest; action: "APPROVE" | "REJECT" | "CANCEL" } | null;

const DECISION_TITLE = { APPROVE: "Approve Request", REJECT: "Reject Request", CANCEL: "Withdraw Request" } as const;

export function EventRequestsWorkspace({ mode, title, description, collegeId }: { mode: "faculty" | "approver"; title: string; description: string; collegeId?: string }) {
  const qc = useQueryClient();
  const uid = useAuthStore((s) => s.user?.uid) ?? "";
  const [tab, setTab] = useState<ListView>(mode === "faculty" ? "mine" : "inbox");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EventRequest | null>(null);
  const [deleting, setDeleting] = useState<EventRequest | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["event-requests", collegeId ?? "", tab], queryFn: () => listRequests(tab, collegeId), staleTime: 15_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["event-requests"] });

  async function confirm() {
    if (!pending) return;
    if (pending.action === "REJECT" && !remark.trim()) { toast({ variant: "destructive", title: "Give a reason for rejecting." }); return; }
    setSaving(true);
    try {
      await actOnRequest(pending.request.id, pending.action, remark.trim() || undefined, collegeId);
      toast({ variant: "success", title: pending.action === "APPROVE" ? "Request approved." : pending.action === "REJECT" ? "Request rejected." : "Request withdrawn." });
      setPending(null);
      setRemark("");
      refresh();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the request" });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await deleteRequest(deleting.id);
      toast({ variant: "success", title: "Request deleted." });
      setDeleting(null);
      refresh();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to delete the request" });
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description}
        actions={mode === "faculty" ? <Button onClick={() => setFormOpen(true)}><Plus className="mr-1.5 h-4 w-4" />New Request</Button> : undefined} />

      {mode === "approver" && (
        <SegmentedTabs value={tab} onChange={(k) => setTab(k as ListView)} options={[{ key: "inbox", label: "Pending" }, { key: "all", label: "All Requests" }]} />
      )}

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">{[1, 2].map((i) => <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted/40" />)}</div>
      ) : isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center" role="alert">
          <p className="text-sm font-medium text-red-800">Unable to load requests.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : !data || data.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center" role="status">
          <CalendarCheck className="mx-auto mb-2 h-10 w-10 text-muted-foreground/60" aria-hidden />
          <p className="text-sm font-medium">{tab === "inbox" ? "Nothing is waiting for your decision." : "No requests yet."}</p>
          {mode === "faculty" && <p className="mt-1 text-xs text-muted-foreground">Use New Request to raise an internal or external event.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {data.map((r) => (
            <RequestCard key={r.id} request={r} viewerUid={uid} canDecide={tab === "inbox"} onChanged={refresh}
              onDecide={(request, action) => { setRemark(""); setPending({ request, action }); }}
              onWithdraw={(request) => { setRemark(""); setPending({ request, action: "CANCEL" }); }}
              onEdit={(request) => setEditing(request)} onDelete={(request) => setDeleting(request)} />
          ))}
        </div>
      )}

      {mode === "faculty" && <EventRequestForm key="new" open={formOpen} onOpenChange={setFormOpen} onCreated={refresh} />}
      {mode === "faculty" && editing && <EventRequestForm key={editing.id} request={editing} open onOpenChange={(open) => { if (!open) setEditing(null); }} onCreated={refresh} />}
      <ConfirmDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }} title="Delete Request"
        description={deleting ? `Delete "${deleting.payload.title}"? This can't be undone.` : undefined}
        confirmLabel="Delete" variant="destructive" onConfirm={confirmDelete} loading={deleteBusy} />

      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending ? DECISION_TITLE[pending.action] : ""}</DialogTitle>
            <DialogDescription>{pending?.request.payload.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>{pending?.action === "REJECT" ? <>Reason<span className="text-destructive"> *</span></> : "Remarks (optional)"}</Label>
            <Textarea rows={3} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void confirm()} loading={saving} variant={pending?.action === "REJECT" ? "destructive" : "default"}>
              {pending ? DECISION_TITLE[pending.action].split(" ")[0] : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
