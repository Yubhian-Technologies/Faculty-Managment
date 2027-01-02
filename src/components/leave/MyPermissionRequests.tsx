"use client";

// The person's own permission requests: what is in flight, what was decided, and the CL taken for late check-ins.
// Material 3 styling (tonal surfaces, status chips, a short timeline) on the app's own tokens - no second UI kit.
import { useState } from "react";
import Link from "next/link";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { cn, dmy, formatDate, formatDateTime } from "@/lib/utils";
import type { AttendancePermission } from "@/lib/attendance/attendancePermission";
import { describePermission, DECIDED_PERMISSION_STATUSES } from "@/lib/leave/permissionView";
import { PERMISSION_STATUS_LABELS, isPendingPermission, type PermissionRequest, type PermissionRequestStatus } from "@/types/permission";

type Row = PermissionRequest & { createdAtMs: number | null };
type Page = { permissions: Row[]; nextCursor: string | null };
type Deductions = {
  deductions: { id: string; dateMs: number | null; days: number; reason: string }[];
  nextCursor: string | null; count: number; clUsedThisYear: number;
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Unable to load your requests.");
  return res.json() as Promise<T>;
}

function usePermissionPages(params: string) {
  return useInfiniteQuery({
    queryKey: ["my-permissions", params],
    queryFn: ({ pageParam }) => getJson<Page>(`/api/leave/permissions/mine?${params}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Near-live: an approver's decision shows within a minute while the page is open.
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function PermissionStatusChip({ status }: { status: PermissionRequestStatus }) {
  const tone = isPendingPermission(status) ? "bg-amber-100 text-amber-900"
    : status === "APPROVED" ? "bg-emerald-100 text-emerald-900"
    : status === "REJECTED" ? "bg-red-100 text-red-900"
    : "bg-muted text-muted-foreground";
  return <span className={cn("shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium", tone)}>{PERMISSION_STATUS_LABELS[status]}</span>;
}

function since(ms: number | null): string {
  if (!ms) return "";
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} d ago`;
}

function RequestItem({ r, onCancel, cancelling }: { r: Row; onCancel?: () => void; cancelling?: boolean }) {
  const view = describePermission(r);
  return (
    <li className="space-y-3 rounded-2xl bg-muted/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{dmy(r.date)} · {r.fromTime} to {r.toTime}</p>
          <p className="break-words text-xs text-muted-foreground">{r.reason}</p>
        </div>
        <PermissionStatusChip status={r.status} />
      </div>
      <ol className="space-y-2 border-l-2 border-primary/30 pl-4 text-xs">
        <li><span className="font-medium">Submitted</span> <span className="text-muted-foreground">{r.createdAtMs ? formatDateTime(new Date(r.createdAtMs)) : ""}</span></li>
        {isPendingPermission(r.status)
          ? <li><span className="font-medium">Waiting</span> <span className="text-muted-foreground">{view.nextAction}</span></li>
          : <li><span className="font-medium">{view.lastAction}</span>{r.decisionNote && <span className="text-muted-foreground"> - {r.decisionNote}</span>}</li>}
      </ol>
      {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} loading={cancelling}>Cancel Request</Button>}
    </li>
  );
}

function Requests({ view }: { view: "current" | "history" }) {
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const params = new URLSearchParams({ view, ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const q = usePermissionPages(params);
  const client = useQueryClient();
  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/leave/permissions/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "CANCEL" }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Unable to cancel the request.");
    },
    onSuccess: () => toast({ variant: "success", title: "Request cancelled." }),
    onError: (e: Error) => toast({ variant: "destructive", title: e.message }),
    onSettled: () => client.invalidateQueries({ queryKey: ["my-permissions"] }),
  });
  const rows = q.data?.pages.flatMap((p) => p.permissions) ?? [];
  return (
    <div className="space-y-3">
      {view === "history" && (
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedTabs value={status} onChange={setStatus}
            options={[{ key: "", label: "All" }, ...DECIDED_PERMISSION_STATUSES.map((s) => ({ key: s, label: PERMISSION_STATUS_LABELS[s] }))]} />
          <label className="text-xs text-muted-foreground">From<Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-xs text-muted-foreground">To<Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading...</p>
        : q.isError ? <p className="text-sm text-destructive">{q.error.message}</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">{view === "current" ? "No requests are waiting." : "No past requests match."}</p>
        : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <RequestItem key={r.id} r={r} cancelling={cancel.isPending && cancel.variables === r.id}
                onCancel={isPendingPermission(r.status) ? () => cancel.mutate(r.id) : undefined} />
            ))}
          </ul>
        )}
      {q.hasNextPage && <Button variant="outline" size="sm" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>Load More</Button>}
    </div>
  );
}

function ClDeductions() {
  const q = useInfiniteQuery({
    queryKey: ["my-permissions", "cl-deductions"],
    queryFn: ({ pageParam }) => getJson<Deductions>(`/api/leave/permissions/cl-deductions${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const first = q.data?.pages[0];
  const rows = q.data?.pages.flatMap((p) => p.deductions) ?? [];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-primary/10 p-4"><p className="text-2xl font-semibold">{first?.count ?? 0}</p><p className="text-xs text-muted-foreground">Late Check-In Deductions</p></div>
        <div className="rounded-2xl bg-muted/50 p-4"><p className="text-2xl font-semibold">{first?.clUsedThisYear ?? 0}</p><p className="text-xs text-muted-foreground">CL Days Used This Year</p></div>
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No Casual Leave has been deducted for late check-ins.</p> : (
        <ul className="divide-y rounded-2xl border">
          {rows.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 p-3 text-sm">
              <div><p className="font-medium">{d.dateMs ? formatDate(new Date(d.dateMs)) : ""}</p><p className="text-xs text-muted-foreground">{d.reason}</p></div>
              <span className="shrink-0 rounded-lg bg-red-100 px-2.5 py-1 text-xs font-medium text-red-900">{d.days} CL</span>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && <Button variant="outline" size="sm" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>Load More</Button>}
    </div>
  );
}

export function MyPermissionRequests() {
  const [tab, setTab] = useState("current");
  return (
    <section id="permission-requests" className="space-y-4 rounded-3xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">My Permission Requests</h2>
        <SegmentedTabs value={tab} onChange={setTab} options={[{ key: "current", label: "Current" }, { key: "history", label: "History" }, { key: "cl", label: "CL Deductions" }]} />
      </div>
      {tab === "cl" ? <ClDeductions /> : <Requests key={tab} view={tab === "history" ? "history" : "current"} />}
    </section>
  );
}

/** Dashboard card: the requests still waiting. Renders nothing when there are none. */
export function PermissionStatusCard({ href }: { href: string }) {
  const q = usePermissionPages("view=current");
  const rows = q.data?.pages[0]?.permissions ?? [];
  // Standing attendance permissions still waiting for an answer.
  const standing = useQuery({
    queryKey: ["my-permissions", "standing"],
    queryFn: () => getJson<{ requests?: AttendancePermission[] }>("/api/college/attendance/permissions?mine=1"),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const waiting = (standing.data?.requests ?? []).filter((p) => p.status === "PENDING");
  if (rows.length === 0 && waiting.length === 0) return null;
  return (
    <section className="space-y-3 rounded-3xl bg-primary/5 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Permission Status</h2>
        <Button asChild size="sm" variant="outline"><Link href={`${href}#permission-requests`}>View All</Link></Button>
      </div>
      <ul className="space-y-2">
        {rows.slice(0, 3).map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{dmy(r.date)} · {r.fromTime} to {r.toTime}</p>
              <p className="text-xs text-muted-foreground">With {describePermission(r).approver} · submitted {since(r.createdAtMs)}</p>
            </div>
            <PermissionStatusChip status={r.status} />
          </li>
        ))}
        {waiting.slice(0, 3).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">Attendance Permission · {dmy(p.from)} to {dmy(p.to)}</p>
              <p className="text-xs text-muted-foreground">Waiting for your approver · submitted {since(Date.parse(p.createdAt))}</p>
            </div>
            <PermissionStatusChip status="PENDING" />
          </li>
        ))}
      </ul>
    </section>
  );
}
