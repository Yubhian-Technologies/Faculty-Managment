"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck, Clock, Inbox, Megaphone, RefreshCw, RotateCcw, Send, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Kpi, Panel, Tag } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { CAMPAIGN_STATUS_LABEL, type CampaignCounts, type CampaignStatus, type RecipientStatus } from "@/lib/whatsapp/midReport";
import { NewNotification } from "./NewNotification";
import { MessagePreview } from "./MessagePreview";
import { AutomaticMessagesPanel } from "./AutomaticMessagesPanel";
import { semLabel } from "@/lib/academic/format";

// HOD > WhatsApp Notifications: Dashboard (totals, the automatic messages to their classes + schedule, latest activity), New Notification, Campaigns (history and each
// campaign's per-student delivery, Refresh Status, Retry Failed, Continue Sending). Everything is this HOD's own.

interface Campaign {
  message?: { header: string; body: string; footer: string };
  id: string; academicYear: string; semester: number; year: number; sectionLabels: string[]; midNumber: number;
  counts: CampaignCounts; status: CampaignStatus; open: boolean; initiatedByName: string; initiatedAt: string; updatedAt: string;
}
interface RecipientRow {
  studentId: string; name: string; rollNumber: string; section: string; to: string; variables: string[]; status: RecipientStatus;
  failureReason: string | null; errorCode: string | null; retryCount: number; submittedAt: string | null; deliveredAt: string | null; canRetry: boolean;
}

const tone = (s: CampaignStatus | RecipientStatus): "good" | "warn" | "crit" | "info" =>
  s === "DELIVERED" || s === "READ" || s === "COMPLETED" ? "good" : s === "FAILED" ? "crit" : s === "PARTIALLY_DELIVERED" || s === "QUEUED" ? "warn" : "info";
const RECIPIENT_LABEL: Record<RecipientStatus, string> = { QUEUED: "Not Sent Yet", SUBMITTED: "Submitted", SENT: "Sent", DELIVERED: "Delivered", READ: "Read", FAILED: "Failed" };

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const d = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(d.error ?? "Unable to complete the request.");
  return d;
}

export function HodWhatsappHome() {
  const [tab, setTab] = useState<"dashboard" | "new" | "campaigns">("dashboard");
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["hod-wa", "campaigns"], staleTime: 30_000,
    queryFn: async () => { const r = await fetch("/api/college/hod/whatsapp/campaigns"); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as { campaigns: Campaign[]; totals: Record<string, number> }; },
  });
  const t = list.data?.totals;

  return (
    <div className="space-y-5">
      <PageHeader title="WhatsApp Notifications" description="Send attendance summaries and mid marks to parents via WhatsApp only for the students you select, and only after you confirm." />
      <SegmentedTabs value={openId ? "campaigns" : tab} onChange={(k) => { setOpenId(null); setTab(k as typeof tab); }}
        options={[{ key: "dashboard", label: "Dashboard" }, { key: "new", label: "New Notification" }, { key: "campaigns", label: "Campaigns" }]} />

      {openId ? <CampaignView id={openId} onBack={() => { setOpenId(null); void list.refetch(); }} />
        : tab === "new" ? <NewNotification onSent={(id) => { void list.refetch(); setOpenId(id); }} />
        : tab === "campaigns" ? <CampaignList campaigns={list.data?.campaigns ?? []} loading={list.isLoading} onOpen={setOpenId} />
        : (
          <div className="space-y-4">
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <Kpi icon={Megaphone} label="Campaigns" value={t?.campaigns ?? "-"} loading={list.isLoading} error={list.isError} />
              <Kpi icon={Inbox} label="Students Selected" value={t?.selected ?? "-"} loading={list.isLoading} error={list.isError} />
              <Kpi icon={Send} label="Messages Submitted" value={t?.submitted ?? "-"} loading={list.isLoading} error={list.isError} />
              <Kpi icon={CheckCheck} label="Delivered" value={t?.delivered ?? "-"} loading={list.isLoading} error={list.isError} />
              <Kpi icon={XCircle} label="Failed" tone={t?.failed ? "crit" : undefined} value={t?.failed ?? "-"} loading={list.isLoading} error={list.isError} />
              <Kpi icon={Clock} label="Pending" value={t?.pending ?? "-"} loading={list.isLoading} error={list.isError} />
            </section>
            <AutomaticMessagesPanel />
            <Panel title="Latest Activity" sub="Your most recent campaigns" loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()}>
              {list.data && (list.data.campaigns.length === 0
                ? <p className="py-6 text-center text-sm text-muted-foreground">No notifications sent yet. Start one from New Notification.</p>
                : <CampaignList campaigns={list.data.campaigns.slice(0, 5)} loading={false} onOpen={setOpenId} bare />)}
            </Panel>
          </div>
        )}
    </div>
  );
}

function CampaignList({ campaigns, loading, onOpen, bare }: { campaigns: Campaign[]; loading: boolean; onOpen: (id: string) => void; bare?: boolean }) {
  if (loading) return <div className="h-32 animate-pulse rounded-lg bg-muted" />;
  if (!campaigns.length) return <p className="py-10 text-center text-sm text-muted-foreground">No campaigns yet.</p>;
  const body = (
    <ul className="divide-y">
      {campaigns.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => onOpen(c.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-left text-sm hover:bg-muted/40">
            <span className="min-w-0">
              <span className="block font-medium">MID-{c.midNumber} · Year {c.year} · Semester {semLabel(c.semester, c.year)} · {c.sectionLabels.join(", ")}</span>
              <span className="block text-xs text-muted-foreground">{formatDateTime(new Date(c.initiatedAt))} · {c.initiatedByName} · {c.academicYear}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">{c.counts.total} students · {c.counts.delivered + c.counts.read} delivered · {c.counts.failed} failed · {c.counts.pending} pending</span>
              <Tag tone={tone(c.status)}>{CAMPAIGN_STATUS_LABEL[c.status]}</Tag>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
  return bare ? body : <Card><CardContent className="p-0">{body}</CardContent></Card>;
}

function CampaignView({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useQuery({
    queryKey: ["hod-wa", "campaign", id], staleTime: 10_000,
    queryFn: async () => { const r = await fetch(`/api/college/hod/whatsapp/campaigns/${id}`); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as { campaign: Campaign; recipients: RecipientRow[] }; },
  });
  const [busy, setBusy] = useState<"" | "refresh" | "retry" | "send">("");
  const [preview, setPreview] = useState<RecipientRow | null>(null);
  const c = q.data?.campaign;

  async function act(kind: "refresh" | "retry" | "send") {
    setBusy(kind);
    try {
      if (kind === "send") {
        for (let guard = 0; guard < 400; guard++) {
          const r = await post<{ remaining: number; deferred: number; busy?: boolean }>(`/api/college/hod/whatsapp/campaigns/${id}/send`);
          if (r.remaining === 0) break;
          // Another window is sending this campaign: wait for it instead of sending again.
          if (r.busy) { await new Promise((res) => setTimeout(res, 5000)); continue; }
          if (r.deferred) await new Promise((res) => setTimeout(res, 3000));
        }
        toast({ title: "Messages submitted." });
      } else if (kind === "refresh") {
        const r = await post<{ updated: number }>(`/api/college/hod/whatsapp/campaigns/${id}/refresh`);
        toast({ title: `Status updated for ${r.updated} message${r.updated === 1 ? "" : "s"}.` });
      } else {
        const r = await post<{ retried: number; refused: number }>(`/api/college/hod/whatsapp/campaigns/${id}/retry`);
        toast({ title: `${r.retried} message${r.retried === 1 ? "" : "s"} sent again${r.refused ? `, ${r.refused} could not be retried` : ""}.` });
      }
      await q.refetch();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(""); }
  }

  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  if (!c) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  const retryable = (q.data?.recipients ?? []).filter((r) => r.canRetry).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-base font-semibold">MID-{c.midNumber} · Year {c.year} · Semester {semLabel(c.semester, c.year)} · {c.sectionLabels.join(", ")}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(new Date(c.initiatedAt))} · {c.initiatedByName} · {c.academicYear} · <Tag tone={tone(c.status)}>{CAMPAIGN_STATUS_LABEL[c.status]}</Tag></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onBack}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
          {c.counts.queued > 0 && <Button onClick={() => void act("send")} loading={busy === "send"}><Send className="mr-1.5 h-4 w-4" />Continue Sending ({c.counts.queued})</Button>}
          <Button variant="outline" onClick={() => void act("refresh")} loading={busy === "refresh"}><RefreshCw className="mr-1.5 h-4 w-4" />Refresh Status</Button>
          <Button variant="outline" onClick={() => void act("retry")} loading={busy === "retry"} disabled={!retryable}><RotateCcw className="mr-1.5 h-4 w-4" />Retry Failed ({retryable})</Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <Tag tone="info">Students {c.counts.total}</Tag><Tag tone="info">Submitted {c.counts.submitted + c.counts.sent}</Tag>
        <Tag tone="good">Delivered {c.counts.delivered + c.counts.read}</Tag><Tag tone="good">Read {c.counts.read}</Tag>
        <Tag tone="crit">Failed {c.counts.failed}</Tag><Tag tone="warn">Pending {c.counts.pending}</Tag>
      </div>
      <p className="text-xs text-muted-foreground">Submitted means WhatsApp accepted the message; it counts as delivered only once WhatsApp confirms delivery. Status is checked every 15 minutes, or when you press Refresh Status.</p>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-3 py-2.5">Student</th><th className="px-3 py-2.5">Regd. No</th><th className="px-3 py-2.5">Section</th><th className="px-3 py-2.5">Parent Number</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Details</th><th className="px-3 py-2.5" /></tr>
            </thead>
            <tbody className="divide-y">
              {(q.data?.recipients ?? []).map((r) => (
                <tr key={r.studentId}>
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.rollNumber}</td>
                  <td className="px-3 py-2">{r.section}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.to}</td>
                  <td className="px-3 py-2"><Tag tone={tone(r.status)}>{RECIPIENT_LABEL[r.status]}</Tag></td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {r.status === "FAILED" ? `${r.failureReason ?? "Failed"}${r.errorCode ? ` (${r.errorCode})` : ""}` : r.deliveredAt ? `Delivered ${formatDateTime(new Date(r.deliveredAt))}` : r.submittedAt ? `Submitted ${formatDateTime(new Date(r.submittedAt))}` : ""}
                    {r.retryCount > 0 && ` · retried ${r.retryCount}x`}
                  </td>
                  <td className="px-3 py-2"><Button size="sm" variant="ghost" onClick={() => setPreview(r)}>Message</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {preview && (
        <Card><CardContent className="space-y-2 p-4">
          <div className="flex items-center justify-between"><p className="text-sm font-medium">{preview.name} · {preview.rollNumber}</p><Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Close</Button></div>
          {c.message && <MessagePreview variables={preview.variables} message={c.message} />}
        </CardContent></Card>
      )}
    </div>
  );
}
