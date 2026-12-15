"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, CheckCheck, ChevronDown, ChevronRight, MessageSquare, Send, Users, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Kpi, Panel, Tag } from "@/components/dashboard/DashboardParts";
import { RunStatusDetail } from "@/components/whatsapp/hod/RunStatusDetail";
import { when, type Schedule } from "@/components/whatsapp/hod/AutomaticMessagesPanel";
import { cn, dmy, formatDateTime } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";

// Principal / VP / College Admin > WhatsApp Notifications: every WhatsApp message to parents from the college, this
// month and last (api/college/whatsapp/dashboard). Number cards, the automatic schedule (set by the College Admin),
// each automatic run with its delivery counts - opened department by department, then student by student - and the
// HODs' Mid marks reports.

type Counts = Record<string, number>;
interface Run {
  runId: string; kind: string; label: string; date: string; students: number; recipients: number; noNumber: number;
  status: string; batchStatus: string | null; counts: Counts | null; perMessage: boolean;
}
interface Campaign { id: string; midNumber: number; year: number; semester: number; sections: string[]; status: string; counts: Counts; byName: string; at: string }
interface Data { schedule: Schedule[]; recipients: string; runs: Run[]; campaigns: Campaign[]; today: string }
type Delivery = { messages: number; queued: number; sent: number; delivered: number; read: number; failed: number };
interface RunSummary { perMessage: boolean; counts: Delivery; departments: { department: string; students: number; counts: Delivery }[] }

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
/** A run's own counts (Treeex's), whichever way it was sent. */
function runFigures(r: Run) {
  const c = r.counts ?? {};
  const total = c.total_recipients ?? c.total ?? r.recipients;
  // Reached = delivered + read (the Delivered % card); the run line shows them apart, like the status chips.
  const delivered = (c.delivered ?? 0) + (c.read ?? 0);
  return { total, sent: c.sent ?? 0, delivered, read: c.read ?? 0, failed: c.failed ?? 0 };
}
const runTag = (r: Run) => r.status === "FAILED" ? <Tag tone="crit">Failed</Tag>
  : r.batchStatus === "completed" ? <Tag tone="good">Completed</Tag>
    : r.batchStatus === "awaiting delivery" ? <Tag tone="warn">Awaiting Delivery</Tag> : <Tag tone="warn">Sending</Tag>;
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "-");

export function CollegeWhatsappDashboard() {
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["college-wa"], staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch("/api/college/whatsapp/dashboard");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      return d as Data;
    },
  });
  const runs = q.data?.runs ?? [];
  const month = q.data?.today.slice(0, 7) ?? "";
  const thisMonth = runs.filter((r) => r.date.startsWith(month));
  const sum = thisMonth.reduce((t, r) => { const f = runFigures(r); return { messages: t.messages + f.total, delivered: t.delivered + f.delivered, read: t.read + f.read, failed: t.failed + f.failed, students: t.students + r.students }; },
    { messages: 0, delivered: 0, read: 0, failed: 0, students: 0 });
  const campaignsThisMonth = (q.data?.campaigns ?? []).filter((c) => c.at.slice(0, 7) === month);

  return (
    <div className="space-y-4">
      <PageHeader title="WhatsApp Notifications" description="Messages to parents from the whole college - automatic attendance messages and the HODs' Mid marks reports." />
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi icon={Users} label="Students Messaged" value={q.data ? sum.students.toLocaleString("en-IN") : "-"} sub="automatic, this month" loading={q.isLoading} error={q.isError} />
        <Kpi icon={Send} label="Messages Sent" value={q.data ? sum.messages.toLocaleString("en-IN") : "-"} sub="this month" loading={q.isLoading} error={q.isError} />
        <Kpi icon={CheckCheck} label="Delivered" value={q.data ? pct(sum.delivered, sum.messages) : "-"} sub={q.data ? `${sum.delivered.toLocaleString("en-IN")} messages` : undefined} loading={q.isLoading} error={q.isError} />
        <Kpi icon={XCircle} label="Failed" value={q.data ? sum.failed.toLocaleString("en-IN") : "-"} sub={q.data ? `${pct(sum.failed, sum.messages)} of messages` : undefined} loading={q.isLoading} error={q.isError} tone={sum.failed > 0 ? "crit" : undefined} />
        <Kpi icon={MessageSquare} label="Mid Marks Reports" value={q.data ? campaignsThisMonth.reduce((n, c) => n + (c.counts.total ?? 0), 0).toLocaleString("en-IN") : "-"} sub={q.data ? `${campaignsThisMonth.length} sent by HODs this month` : undefined} loading={q.isLoading} error={q.isError} />
      </section>

      <Panel title="Automatic Messages - Schedule" sub="Set by the College Admin (Settings > WhatsApp Messages to Parents)" loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()}>
        {q.data && (
          <ul className="divide-y text-sm">
            {q.data.schedule.map((s) => (
              <li key={s.kind} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-muted-foreground" /><span className="font-medium">{s.label}</span></span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {s.enabled ? when(s) : !s.templateSet ? "Template not set up yet" : "Switched off"}
                  {s.lastRunDate && <span>· last run {dmy(s.lastRunDate)}</span>}
                  <Tag tone={s.enabled ? "good" : "info"}>{s.enabled ? "On" : "Off"}</Tag>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Automatic Messages Sent" sub="This month and last. Open a message to see it department by department, then each student's delivery status." loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()}>
        {q.data && (runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No automatic messages have been sent yet.</p>
        ) : (
          <ul className="divide-y">
            {runs.map((r) => {
              const isOpen = open === r.runId;
              const f = runFigures(r);
              return (
                <li key={r.runId}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.runId)} className="flex w-full flex-wrap items-center justify-between gap-2 px-2 py-3 text-left text-sm hover:bg-muted/40">
                    <span className="flex min-w-0 items-center gap-2">
                      {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                      <span>
                        <span className="block font-medium">{r.label} · {dmy(r.date)}</span>
                        <span className="block text-xs text-muted-foreground">{r.students.toLocaleString("en-IN")} students{r.noNumber ? ` · ${r.noNumber} without a number` : ""}</span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {f.total} messages · {f.delivered - f.read} delivered · {f.read} read · {f.failed} failed{f.total - f.delivered - f.failed > 0 ? ` · ${f.total - f.delivered - f.failed} not delivered yet` : ""}
                      {runTag(r)}
                    </span>
                  </button>
                  {isOpen && <div className="px-4 pb-4 sm:px-8"><RunDepartments run={r} /></div>}
                </li>
              );
            })}
          </ul>
        ))}
      </Panel>

      <Panel title="Mid Marks Reports by HODs" sub="Attendance + Mid marks sent to parents on demand from HOD > WhatsApp Notifications, this month and last." loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()}>
        {q.data && (q.data.campaigns.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No Mid marks reports have been sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-2 py-2 font-medium">Sent On</th><th className="px-2 py-2 font-medium">By</th><th className="px-2 py-2 font-medium">Class</th>
                <th className="px-2 py-2 text-right font-medium">Students</th><th className="px-2 py-2 text-right font-medium">Delivered</th><th className="px-2 py-2 text-right font-medium">Failed</th>
              </tr></thead>
              <tbody className="divide-y">
                {q.data.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap px-2 py-2">{formatDateTime(new Date(c.at))}</td>
                    <td className="px-2 py-2">{c.byName}</td>
                    <td className="px-2 py-2">MID-{c.midNumber} · {ROMAN[c.year] ?? c.year} Year, Semester {semLabel(c.semester, c.year)}<span className="block text-xs text-muted-foreground">{c.sections.join(", ")}</span></td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.counts.total ?? 0}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{(c.counts.delivered ?? 0) + (c.counts.read ?? 0)}</td>
                    <td className={cn("px-2 py-2 text-right tabular-nums", (c.counts.failed ?? 0) > 0 && "text-destructive")}>{c.counts.failed ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Panel>
    </div>
  );
}

/** One run, department by department; a department opens its students' delivery status. */
function RunDepartments({ run }: { run: Run }) {
  const [dept, setDept] = useState<string | null>(null);
  const base = `/api/college/whatsapp/dashboard/${encodeURIComponent(run.runId)}`;
  const q = useQuery({
    queryKey: ["college-wa", "run", run.runId], staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch(base);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      return d as RunSummary;
    },
  });
  if (q.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (q.isError || !q.data) return <p className="text-sm text-destructive">{(q.error as Error)?.message || "Unable to load this message."}</p>;
  if (!q.data.departments.length) return <p className="text-sm text-muted-foreground">This message went out before class-wise records were kept - only the college&apos;s total is known.</p>;
  return (
    <div className="space-y-3">
      {!q.data.perMessage && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">This message went out as one batch - per-student delivery status is not known, only who was messaged.</p>}
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
            <th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 text-right font-medium">Students</th>
            {q.data.perMessage && <><th className="px-3 py-2 text-right font-medium">Delivered</th><th className="px-3 py-2 text-right font-medium">Read</th><th className="px-3 py-2 text-right font-medium">Not Delivered Yet</th><th className="px-3 py-2 text-right font-medium">Failed</th></>}
          </tr></thead>
          <tbody className="divide-y">
            {q.data.departments.map((d) => (
              <tr key={d.department} onClick={() => setDept(dept === d.department ? null : d.department)} className={cn("cursor-pointer hover:bg-muted/40", dept === d.department && "bg-primary/5")}>
                <td className="px-3 py-2 font-medium text-primary underline-offset-2 hover:underline">{d.department}</td>
                <td className="px-3 py-2 text-right tabular-nums">{d.students}</td>
                {q.data.perMessage && <>
                  <td className="px-3 py-2 text-right tabular-nums">{d.counts.delivered + d.counts.read}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{d.counts.read}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{d.counts.queued + d.counts.sent}</td>
                  <td className={cn("px-3 py-2 text-right tabular-nums", d.counts.failed > 0 && "text-destructive")}>{d.counts.failed}</td>
                </>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dept && (
        <div className="rounded-md border p-3">
          <p className="mb-2 text-sm font-semibold">{dept}</p>
          <RunStatusDetail runId={run.runId} url={`${base}?department=${encodeURIComponent(dept)}`} who={`${dept} students' messages:`}
            fallback={<p className="text-sm text-muted-foreground">Per-student delivery status is not known for this message.</p>} />
        </div>
      )}
    </div>
  );
}
