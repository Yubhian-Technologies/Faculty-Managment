"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Download, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { ExportReportDialog } from "./ExportReportDialog";
import { RequestCard } from "./RequestCard";

// One workspace, composed per role:
//   faculty   - raise a request, follow it, then add the plan and the report
//   approver  - HOD / Principal / Accounts: what waits for my decision, and everything I oversee
// Accounts works across a location, so it passes the college it picked as `collegeId`.

type Pending = { request: EventRequest; action: "APPROVE" | "REJECT" | "CANCEL" } | null;
type BucketKey = "pending" | "approved" | "completed" | "other";
type StatusFilter = "all" | BucketKey;
type TypeFilter = "ALL" | "INTERNAL" | "EXTERNAL";

const DECISION_TITLE = { APPROVE: "Approve Request", REJECT: "Reject Request", CANCEL: "Withdraw Request" } as const;

const BUCKETS: { key: BucketKey; tabLabel: string; heading: string; dot: string }[] = [
  { key: "pending", tabLabel: "In Progress", heading: "In Progress", dot: "bg-amber-400" },
  { key: "approved", tabLabel: "Approved", heading: "Approved · Active & Awaiting Closure", dot: "bg-emerald-500" },
  { key: "completed", tabLabel: "Completed", heading: "Completed", dot: "bg-primary" },
  { key: "other", tabLabel: "Rejected / Withdrawn", heading: "Rejected / Withdrawn", dot: "bg-red-500" },
];

function bucketOf(r: EventRequest): BucketKey {
  if (r.status === "PENDING") return "pending";
  if (r.status === "APPROVED") return r.payload.closure?.status === "VERIFIED" ? "completed" : "approved";
  return "other";
}

export function EventRequestsWorkspace({ mode, title, description, collegeId }: { mode: "faculty" | "approver"; title: string; description: string; collegeId?: string }) {
  const qc = useQueryClient();
  const uid = useAuthStore((s) => s.user?.uid) ?? "";
  const [tab, setTab] = useState<ListView>(mode === "faculty" ? "mine" : "inbox");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EventRequest | null>(null);
  const [deleting, setDeleting] = useState<EventRequest | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const role = useAuthStore((s) => s.user?.role);

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["event-requests", collegeId ?? "", tab], queryFn: () => listRequests(tab, collegeId), staleTime: 15_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["event-requests"] });

  // The count on "To Approve": the same query (and cache) as that tab, so opening the page reads it once.
  const { data: toApprove } = useQuery({ queryKey: ["event-requests", collegeId ?? "", "inbox"], queryFn: () => listRequests("inbox", collegeId), staleTime: 15_000, enabled: mode === "approver" });

  const showStatusTabs = mode === "faculty" || tab === "all";
  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data ?? []).filter((r) => {
      const kind = r.payload.eventType ?? "EXTERNAL";
      if (typeFilter !== "ALL" && kind !== typeFilter) return false;
      if (!q) return true;
      return (
        r.payload.title.toLowerCase().includes(q)
        || r.payload.venue.toLowerCase().includes(q)
        || r.requesterName.toLowerCase().includes(q)
        || r.payload.department.toLowerCase().includes(q)
      );
    });
  }, [data, search, typeFilter]);

  const bucketCounts = useMemo(() => {
    const counts: Record<BucketKey, number> = { pending: 0, approved: 0, completed: 0, other: 0 };
    for (const r of baseFiltered) counts[bucketOf(r)]++;
    return counts;
  }, [baseFiltered]);

  const grouped = useMemo(() => {
    const byBucket: Record<BucketKey, EventRequest[]> = { pending: [], approved: [], completed: [], other: [] };
    for (const r of baseFiltered) byBucket[bucketOf(r)].push(r);
    return BUCKETS
      .filter((b) => !showStatusTabs || statusFilter === "all" || statusFilter === b.key)
      .map((b) => ({ ...b, heading: tab === "inbox" && b.key === "pending" ? "To Approve" : b.heading, items: byBucket[b.key] }))
      .filter((b) => b.items.length > 0);
  }, [baseFiltered, showStatusTabs, statusFilter, tab]);

  const hasActiveFilters = statusFilter !== "all" || typeFilter !== "ALL" || search.trim() !== "";
  const visibleCount = grouped.reduce((n, g) => n + g.items.length, 0);
  const clearFilters = () => { setStatusFilter("all"); setTypeFilter("ALL"); setSearch(""); };
  const renderCard = (r: EventRequest) => (
    <RequestCard
      key={r.id}
      request={r}
      viewerUid={uid}
      canDecide={tab === "inbox"}
      collegeId={collegeId}
      onChanged={refresh}
      onDecide={(request, action) => { setRemark(""); setPending({ request, action }); }}
      onWithdraw={(request) => { setRemark(""); setPending({ request, action: "CANCEL" }); }}
      onEdit={(request) => setEditing(request)}
      onDelete={(request) => setDeleting(request)}
    />
  );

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
        actions={mode === "faculty"
          ? <Button onClick={() => setFormOpen(true)}><Plus className="mr-1.5 h-4 w-4" />New Request</Button>
          // Accounts (it names a college) is not part of the report; HOD, Principal, Vice Principal and College Admin are.
          : !collegeId ? <Button variant="outline" onClick={() => setReportOpen(true)}><Download className="mr-1.5 h-4 w-4" />Download Report</Button> : undefined} />

      {mode === "approver" && (
        <div className="space-y-2">
          <SegmentedTabs value={tab} onChange={(k) => { setTab(k as ListView); setStatusFilter("all"); }} options={[{ key: "inbox", label: toApprove?.length ? `To Approve (${toApprove.length})` : "To Approve" }, { key: "all", label: "All Requests" }]} />
          <p className="text-sm text-muted-foreground">{tab === "inbox" ? "Requests you need to approve or reject." : "Every request you oversee, at any stage."}</p>
        </div>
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
        <div className="space-y-5">
          <div className="space-y-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={mode === "faculty" ? "Search by event title or venue..." : "Search by event title, venue, faculty, or department..."}
                  className="bg-background pl-9"
                  aria-label="Search event requests"
                />
              </div>
              <SegmentedTabs
                value={typeFilter}
                onChange={(k) => setTypeFilter(k as TypeFilter)}
                options={[
                  { key: "ALL", label: "All Types" },
                  { key: "INTERNAL", label: "Internal" },
                  { key: "EXTERNAL", label: "External" },
                ]}
              />
            </div>

            {showStatusTabs && (
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter by request status">
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === "all"}
                  onClick={() => setStatusFilter("all")}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    statusFilter === "all"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All
                  <span className={`tabular-nums ${statusFilter === "all" ? "opacity-90" : "text-muted-foreground"}`}>{baseFiltered.length}</span>
                </button>
                {BUCKETS.map((b) => {
                  const active = statusFilter === b.key;
                  const count = bucketCounts[b.key];
                  return (
                    <button
                      key={b.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(b.key)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${active ? "bg-primary-foreground" : b.dot}`} aria-hidden />
                      {b.tabLabel}
                      <span className={`tabular-nums ${active ? "opacity-90" : "text-muted-foreground"}`}>{count}</span>
                    </button>
                  );
                })}
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-7 px-2 text-xs"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            )}
          </div>

          {visibleCount === 0 ? (
            <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center" role="status">
              <p className="text-sm font-medium">No requests match the selected filters.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={clearFilters}
              >
                Clear filters
              </Button>
            </div>
          ) : showStatusTabs && statusFilter === "all" ? (
            <div className="space-y-6">
              {grouped.map((group) => (
                <section key={group.key} className="space-y-3">
                  <div className="flex items-center gap-2 border-b pb-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${group.dot}`} aria-hidden />
                    <h2 className="text-sm font-semibold tracking-tight text-foreground">{group.heading}</h2>
                    <Badge variant="secondary" className="ml-1 tabular-nums">{group.items.length}</Badge>
                  </div>
                  <div className="space-y-3">
                    {group.items.map(renderCard)}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {grouped.flatMap((g) => g.items).map(renderCard)}
            </div>
          )}
        </div>
      )}

      {mode === "faculty" && <EventRequestForm key="new" open={formOpen} onOpenChange={setFormOpen} onCreated={refresh} />}
      {mode === "faculty" && editing && <EventRequestForm key={editing.id} request={editing} open onOpenChange={(open) => { if (!open) setEditing(null); }} onCreated={refresh} />}
      {mode === "approver" && !collegeId && <ExportReportDialog open={reportOpen} onOpenChange={setReportOpen} scopeLabel={role === "HOD" ? "My Departments" : "Whole College"} />}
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
