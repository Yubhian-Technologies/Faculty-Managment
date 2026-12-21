"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { Tag } from "@/components/dashboard/DashboardParts";
import { cn, formatDateTime } from "@/lib/utils";

// One automatic message run, opened on the HOD's WhatsApp dashboard: the delivery status of each message to the
// HOD's own students (api/college/hod/whatsapp/automatic/[runId]) - counts as filter chips, then class by class.
type Msg = { to: string; status: string; error: string | null; at: string | null };
interface Detail {
  perMessage: boolean; batchStatus: string | null;
  counts: { messages: number; queued: number; sent: number; delivered: number; read: number; failed: number };
  classes: { label: string; students: { studentId: string; name: string; rollNumber: string; to: string[]; messages: Msg[] }[] }[];
}
type Filter = "ALL" | "PENDING" | "DELIVERED" | "READ" | "FAILED";
const LABEL: Record<string, { text: string; tone: "good" | "warn" | "crit" | "info" }> = {
  QUEUED: { text: "Waiting to Send", tone: "info" }, SUBMITTED: { text: "Sent", tone: "warn" }, SENT: { text: "Sent", tone: "warn" },
  DELIVERED: { text: "Delivered", tone: "good" }, READ: { text: "Read", tone: "good" }, FAILED: { text: "Failed", tone: "crit" },
};
// A read message was delivered too, so "Delivered" counts and lists both.
const inFilter = (m: Msg, f: Filter) => f === "ALL" || (f === "PENDING" ? ["QUEUED", "SUBMITTED", "SENT"].includes(m.status) : f === "DELIVERED" ? m.status === "DELIVERED" || m.status === "READ" : m.status === f);

/** `url` = where the run's status comes from (default: the HOD's own classes); `who` names whose messages they are. */
export function RunStatusDetail({ runId, fallback, url, who = "WhatsApp Message Statistics:" }: { runId: string; fallback: React.ReactNode; url?: string; who?: string }) {
  const src = url ?? `/api/college/hod/whatsapp/automatic/${encodeURIComponent(runId)}`;
  const [filter, setFilter] = useState<Filter>("ALL");
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["wa-run", src], staleTime: 30_000, refetchInterval: 60_000,
    queryFn: async () => {
      const r = await fetch(src);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      return d as Detail;
    },
  });
  // Refresh Status: asks Treeex now (read only, api/college/whatsapp/runs/[runId]/refresh), then reloads this view and
  // the dashboard's run counts.
  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await fetch(`/api/college/whatsapp/runs/${encodeURIComponent(runId)}/refresh`, { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Unable to refresh the status.");
      if (d.busy) toast({ title: "Status is already being refreshed. Showing the latest." });
      await Promise.all([q.refetch(), qc.invalidateQueries({ predicate: (k) => ["college-wa", "hod-wa"].includes(String(k.queryKey[0])) })]);
    } catch (e) {
      toast({ title: (e as Error).message, variant: "destructive" });
    } finally {
      setRefreshing(false);
    }
  };
  if (q.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (q.isError || !q.data) return <p className="text-sm text-destructive">{(q.error as Error)?.message || "Unable to load the delivery status."}</p>;
  const d = q.data;
  if (!d.perMessage) return <>
    <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">This message went out before per-student delivery status was recorded - only the college&apos;s total is known.</p>
    {fallback}
  </>;
  const c = d.counts;
  const chips: [Filter, string, number][] = [["ALL", "All", c.messages], ["PENDING", "Not Delivered Yet", c.queued + c.sent], ["DELIVERED", "Delivered", c.delivered + c.read], ["READ", "Read", c.read], ["FAILED", "Failed", c.failed]];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-muted-foreground">{who}</span>
        {chips.map(([k, l, n]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={cn("rounded-full border px-3 py-1 text-xs font-medium", filter === k ? "border-foreground bg-foreground text-background" : "bg-card hover:border-primary", k === "FAILED" && n > 0 && filter !== k && "border-red-300 text-red-700 dark:text-red-400")}>
            {l} ({n})
          </button>
        ))}
        <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="hidden sm:inline">Updates every 15 minutes</span>
          <Button type="button" size="sm" variant="outline" className="h-7" disabled={refreshing} onClick={refresh}>
            <RefreshCw className={cn("mr-1 h-3.5 w-3.5", refreshing && "animate-spin")} />{refreshing ? "Refreshing..." : "Refresh Status"}
          </Button>
        </span>
      </div>
      {d.classes.map((cl) => {
        const rows = cl.students.flatMap((s) => (s.messages.length ? s.messages : [{ to: s.to[0] ?? "", status: "QUEUED", error: null, at: null }]).filter((m) => inFilter(m, filter)).map((m, i) => ({ s, m, i })));
        if (!rows.length) return null;
        return (
          <div key={cl.label}>
            <p className="text-xs font-semibold text-muted-foreground">{cl.label} · {rows.length}</p>
            <ul className="mt-1 divide-y rounded-md border text-sm">
              {rows.map(({ s, m, i }) => {
                const lab = LABEL[m.status] ?? { text: m.status, tone: "info" as const };
                return (
                  <li key={`${s.studentId}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                    <span className="min-w-0">{s.name} <span className="text-xs text-muted-foreground">{s.rollNumber}</span>
                      {m.error && <span className="block text-xs text-destructive">{m.error}</span>}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{m.to}</span>
                      {m.at && <span className="hidden sm:inline">Sent {formatDateTime(new Date(m.at))}</span>}
                      <Tag tone={lab.tone}>{lab.text}</Tag>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
