"use client";

import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CheckCheck, ChevronDown, ChevronRight, Clock, MessageSquare, XCircle } from "lucide-react";
import {
  campaignFigures, formatMetricPct, formatOutcomeSub, latestStatementGap, monthKeys, runFigures, summarizeMonth,
  type Figures, type MonthSummary,
} from "@/lib/whatsapp/collegeSummary";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CRIT, GOOD, Panel, Tag, WARN } from "@/components/dashboard/DashboardParts";
import { RunStatusDetail } from "@/components/whatsapp/hod/RunStatusDetail";
import { when, type Schedule } from "@/components/whatsapp/hod/AutomaticMessagesPanel";
import { cn, dmy, formatDateTime } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { semLabel } from "@/lib/academic/format";

// Principal / VP / College Admin > WhatsApp Notifications: every WhatsApp message to parents from the college, this
// month and last (api/college/whatsapp/dashboard). The month's messages (automatic attendance alerts + the HODs' Mid
// marks reports) as delivered / awaiting delivery / failed, a breakdown by message type, the students the alerts could
// not reach for want of a parent number, the automatic schedule (set by the College Admin), each automatic run -
// opened department by department, then student by student - and the HODs' Mid marks reports.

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
const n = (v: number) => v.toLocaleString("en-IN");
const monthLabel = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" }); };
const runTag = (r: Run) => r.status === "FAILED" ? <Tag tone="crit">Failed</Tag>
  : r.batchStatus === "completed" ? <Tag tone="good">Completed</Tag>
    : r.batchStatus === "awaiting delivery" ? <Tag tone="warn">Awaiting Delivery</Tag> : <Tag tone="warn">Sending</Tag>;

export function CollegeWhatsappDashboard() {
  const [open, setOpen] = useState<string | null>(null);
  const [which, setWhich] = useState<"current" | "previous">("current");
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
  const campaigns = q.data?.campaigns ?? [];
  const order = (q.data?.schedule ?? []).map((s) => s.kind);
  const months = monthKeys(q.data?.today ?? "2000-01-01");
  const month = which === "current" ? months.current : months.previous;
  const other = which === "current" ? months.previous : months.current;
  const sum = summarizeMonth(runs, campaigns, month, order);
  const otherSum = summarizeMonth(runs, campaigns, other, order);
  const gap = latestStatementGap(runs);
  const loading = q.isLoading, error = q.isError, retry = () => void q.refetch();
  const parentsOnly = q.data?.recipients !== "PARENT_AND_STUDENT";

  return (
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp Notifications"
        description="All messages sent to parents across the college, including auto-generated attendance notifications and mid-term marks reports from the HODs."
      />

      {/* ── The month at a glance ─────────────────────────────────────────── */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-muted/30 px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-tight sm:text-lg">Monthly WhatsApp Messages to Parents: Sent, Pending, and Failed</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {q.data ? monthLabel(month) : "This month"} · attendance alerts and Mid marks reports
            </p>
          </div>
          <div role="tablist" aria-label="Month" className="inline-flex shrink-0 rounded-lg border bg-background p-0.5 text-xs font-medium">
            {(["current", "previous"] as const).map((w) => (
              <button key={w} type="button" role="tab" aria-selected={which === w} onClick={() => setWhich(w)}
                className={cn("rounded-md px-3 py-1.5 transition", which === w ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {w === "current" ? "This Month" : "Last Month"}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <div className="m-4 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
            Unable to load the messages. Try again.
            <button type="button" onClick={retry} className="text-xs font-medium hover:underline">Retry</button>
          </div>
        ) : loading ? (
          <div className="grid gap-4 p-5 lg:grid-cols-[240px_1fr]">
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="space-y-3"><div className="h-3 animate-pulse rounded-full bg-muted" /><div className="grid gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />)}</div></div>
          </div>
        ) : (
          <div className="grid gap-4 p-4 sm:p-5 xl:grid-cols-2">
            <ReportBlock icon={CalendarClock} title="Attendance Alerts"
              f={sum.automatic} last={otherSum.automatic} lastLabel={which === "current" ? "Last month" : "This month so far"} month={monthLabel(month)} />
            <ReportBlock icon={MessageSquare} title="Mid Marks Reports"
              f={sum.midMarks} last={otherSum.midMarks} lastLabel={which === "current" ? "Last month" : "This month so far"} month={monthLabel(month)} />
          </div>
        )}
      </Card>

      {/* ── By message type + missing parent numbers ─────────────────────── */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title="Attendance Alerts by Type" loading={loading} error={error} onRetry={retry}>
          <ByTypeTable sum={sum} />
        </Panel>
        <MissingNumbersCard sum={sum} month={month} gap={gap} parentsOnly={parentsOnly} loading={loading} error={error} onRetry={retry} />
      </div>

      <Panel title="Automatic Messages - Schedule" sub="Set by the College Admin (Settings > WhatsApp Messages to Parents)" loading={loading} error={error} onRetry={retry}>
        {q.data && (
          <ul className="grid gap-2 sm:grid-cols-2">
            {q.data.schedule.map((s) => (
              <li key={s.kind} className={cn("flex items-start justify-between gap-3 rounded-xl border p-3", !s.enabled && "bg-muted/30")}>
                <span className="flex min-w-0 items-start gap-2.5">
                  <span className={cn("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg", s.enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}><CalendarClock className="h-3.5 w-3.5" /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{s.label}</span>
                    <span className="block text-xs text-muted-foreground">{s.enabled ? when(s) : !s.templateSet ? "Template not set up yet" : "Switched off"}</span>
                    {s.lastRunDate && <span className="block text-xs text-muted-foreground">Last sent {dmy(s.lastRunDate)}</span>}
                  </span>
                </span>
                <Tag tone={s.enabled ? "good" : "info"}>{s.enabled ? "On" : "Off"}</Tag>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Automatic Messages Sent" sub="Message detail view: department-wise summary first, then student-level delivery status (sent, delivered, failed)." loading={loading} error={error} onRetry={retry}>
        {q.data && (runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No automatic messages have been sent yet.</p>
        ) : (
          <ul className="divide-y">
            {runs.map((r, i) => {
              const isOpen = open === r.runId;
              const f = runFigures(r);
              const newMonth = i === 0 || runs[i - 1].date.slice(0, 7) !== r.date.slice(0, 7);
              return (
                <Fragment key={r.runId}>
                  {newMonth && <li className="bg-muted/40 px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{monthLabel(r.date.slice(0, 7))}</li>}
                  <li>
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.runId)} className="grid w-full items-center gap-3 px-2 py-3 text-left text-sm hover:bg-muted/40 md:grid-cols-[minmax(0,1fr)_260px_auto]">
                      <span className="flex min-w-0 items-center gap-2">
                        {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                        <span className="min-w-0">
                          <span className="block font-medium">{r.label} · {dmy(r.date)}</span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            {n(f.total)} {f.total === 1 ? "message" : "messages"} for {n(Math.max(0, r.students - r.noNumber))} {r.students - r.noNumber === 1 ? "student" : "students"}
                          </span>
                        </span>
                      </span>
                      <span className="min-w-0 pl-6 md:pl-0">
                        <StackBar f={f} className="h-1.5" />
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {formatMetricPct(f.delivered, f.total)} delivered{f.read > 0 ? ` (${n(f.read)} read)` : ""} · {n(f.awaiting)} awaiting · <span className={cn(f.failed > 0 && "text-destructive")}>{n(f.failed)} failed</span>
                        </span>
                      </span>
                      <span className="pl-6 md:pl-0">{runTag(r)}</span>
                    </button>
                    {isOpen && <div className="px-4 pb-4 sm:px-8"><RunDepartments run={r} /></div>}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        ))}
      </Panel>

      <Panel title="Mid Marks Reports by HODs" sub="Attendance and Mid marks sent to parents by each HOD." loading={loading} error={error} onRetry={retry}>
        {q.data && (campaigns.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No Mid marks reports have been sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-2 py-2 font-medium">Sent On</th><th className="px-2 py-2 font-medium">By</th><th className="px-2 py-2 font-medium">Class</th>
                <th className="px-2 py-2 text-right font-medium">Messages</th><th className="min-w-[140px] px-2 py-2 font-medium">Delivered</th>
                <th className="px-2 py-2 text-right font-medium">Awaiting</th><th className="px-2 py-2 text-right font-medium">Failed</th>
              </tr></thead>
              <tbody className="divide-y">
                {campaigns.map((c) => {
                  const f = campaignFigures(c);
                  return (
                    <tr key={c.id} className="align-top">
                      <td className="whitespace-nowrap px-2 py-2">{formatDateTime(new Date(c.at))}</td>
                      <td className="px-2 py-2">{c.byName}</td>
                      <td className="px-2 py-2">MID-{c.midNumber} · {ROMAN[c.year] ?? c.year} Year, Semester {semLabel(c.semester, c.year)}<span className="block text-xs text-muted-foreground">{c.sections.join(", ")}</span></td>
                      <td className="px-2 py-2 text-right tabular-nums">{n(f.total)}</td>
                      <td className="px-2 py-2">
                        <StackBar f={f} className="h-1.5" />
                        <span className="mt-1 block text-xs tabular-nums text-muted-foreground">{n(f.delivered)} · {formatMetricPct(f.delivered, f.total)}</span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{n(f.awaiting)}</td>
                      <td className={cn("px-2 py-2 text-right tabular-nums", f.failed > 0 && "text-destructive")}>{n(f.failed)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </Panel>
    </div>
  );
}

/** Delivered / awaiting / failed as one bar (green / amber / red, labelled beside it). */
function StackBar({ f, className }: { f: Figures; className?: string }) {
  const parts = [{ v: f.delivered, c: GOOD, l: "Delivered" }, { v: f.awaiting, c: WARN, l: "Awaiting delivery" }, { v: f.failed, c: CRIT, l: "Failed" }];
  return (
    <div className={cn("flex w-full gap-0.5 overflow-hidden rounded-full bg-muted", className)} role="img"
      aria-label={f.total > 0 ? parts.map((p) => `${p.l} ${formatOutcomeSub(p.v, f.total)}`).join(", ") : "No messages"}>
      {f.total > 0 && parts.filter((p) => p.v > 0).map((p) => (
        <i key={p.l} className="block h-full" style={{ width: `${(p.v / f.total) * 100}%`, minWidth: 4, background: p.c }} title={`${p.l}: ${formatOutcomeSub(p.v, f.total)}`} />
      ))}
    </div>
  );
}

function Outcome({ icon: Icon, color, label, count, total }: { icon: typeof CheckCheck; color: string; label: string; count: number; total: number }) {
  return (
    <div className="rounded-xl border bg-background p-3">
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />{label}
        <Icon className="ml-auto h-4 w-4" style={{ color }} />
      </p>
      <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums">{formatMetricPct(count, total)}</p>
      <p className="text-xs font-medium tabular-nums text-muted-foreground">{formatOutcomeSub(count, total)}</p>
    </div>
  );
}

/** One report (attendance alerts, or Mid marks reports): its own total, bar and delivered / awaiting / failed. */
function ReportBlock({ icon: Icon, title, f, last, lastLabel, month }: {
  icon: typeof CheckCheck; title: string; f: Figures; last: Figures; lastLabel: string; month: string;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4" aria-label={title}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold leading-tight">{title}</h3>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Total Messages</p>
          <p className="text-3xl font-bold leading-tight tracking-tight tabular-nums">{n(f.total)}</p>
        </div>
      </div>
      {f.total === 0 ? (
        <p className="rounded-lg bg-muted/50 px-3 py-6 text-center text-sm text-muted-foreground">No messages were sent in {month}.</p>
      ) : (
        <>
          <StackBar f={f} className="h-2.5" />
          <div className="grid gap-2.5 sm:grid-cols-3">
            <Outcome icon={CheckCheck} color={GOOD} label="Delivered" count={f.delivered} total={f.total} />
            <Outcome icon={Clock} color={WARN} label="Awaiting Delivery" count={f.awaiting} total={f.total} />
            <Outcome icon={XCircle} color={CRIT} label="Failed" count={f.failed} total={f.total} />
          </div>
        </>
      )}
      <p className="mt-auto border-t pt-2 text-xs text-muted-foreground">
        {lastLabel}: <span className="font-medium text-foreground">{n(last.total)}</span> messages{last.total > 0 && <>, {formatMetricPct(last.delivered, last.total)} delivered</>}
      </p>
    </section>
  );
}

function ByTypeTable({ sum }: { sum: MonthSummary }) {
  const rows = sum.byKind.map((k) => ({ key: k.kind, label: k.label, sends: k.runs, f: k as Figures, noNumber: k.noNumber as number | null }));
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No attendance alerts were sent in this month.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground">
          <th className="px-2 py-2 font-medium">Message</th><th className="px-2 py-2 text-right font-medium">Times Sent</th>
          <th className="px-2 py-2 text-right font-medium">Messages</th><th className="min-w-[150px] px-2 py-2 font-medium">Delivered</th>
          <th className="px-2 py-2 text-right font-medium">Awaiting</th><th className="px-2 py-2 text-right font-medium">Failed</th>
          <th className="px-2 py-2 text-right font-medium">No Parent Number</th>
        </tr></thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="px-2 py-2.5 font-medium">{r.label}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{n(r.sends)}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{n(r.f.total)}</td>
              <td className="px-2 py-2.5">
                <StackBar f={r.f} className="h-1.5" />
                <span className="mt-1 block text-xs tabular-nums text-muted-foreground">{n(r.f.delivered)} · {formatMetricPct(r.f.delivered, r.f.total)}</span>
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">{n(r.f.awaiting)}</td>
              <td className={cn("px-2 py-2.5 text-right tabular-nums", r.f.failed > 0 && "text-destructive")}>{n(r.f.failed)}</td>
              <td className={cn("px-2 py-2.5 text-right tabular-nums", (r.noNumber ?? 0) > 0 && "text-amber-700")}>{r.noNumber == null ? "-" : n(r.noNumber)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="border-t font-semibold">
          <td className="px-2 py-2.5">Total</td><td />
          <td className="px-2 py-2.5 text-right tabular-nums">{n(sum.automatic.total)}</td>
          <td className="px-2 py-2.5 text-xs tabular-nums">{n(sum.automatic.delivered)} · {formatMetricPct(sum.automatic.delivered, sum.automatic.total)}</td>
          <td className="px-2 py-2.5 text-right tabular-nums">{n(sum.automatic.awaiting)}</td>
          <td className={cn("px-2 py-2.5 text-right tabular-nums", sum.automatic.failed > 0 && "text-destructive")}>{n(sum.automatic.failed)}</td>
          <td className={cn("px-2 py-2.5 text-right tabular-nums", sum.noNumber > 0 && "text-amber-700")}>{n(sum.noNumber)}</td>
        </tr></tfoot>
      </table>
          </div>
  );
}

/** The students the alerts could not reach because no parent mobile number is on their record. */
function MissingNumbersCard({ sum, month, gap, parentsOnly, loading, error, onRetry }: {
  sum: MonthSummary; month: string; gap: ReturnType<typeof latestStatementGap>; parentsOnly: boolean; loading: boolean; error: boolean; onRetry: () => void;
}) {
  const [listOpen, setListOpen] = useState(false);
  const nothing = !gap?.noNumber && sum.noNumber === 0;
  return (
    <Panel title={`Alerts Not Sent in ${monthLabel(month)}`} loading={loading} error={error} onRetry={onRetry}
      className={cn(!nothing && "border-amber-200 bg-amber-50/40")}>
      {nothing ? (
        <p className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCheck className="mt-0.5 h-4 w-4 shrink-0" />Every student the alerts were meant for had a parent mobile number.
        </p>
      ) : (
        <div className="space-y-4">
          {gap && gap.noNumber > 0 && (
            <div className="rounded-xl border border-amber-200 bg-background p-3.5">
              <p className="flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight tabular-nums text-amber-700">{n(gap.noNumber)}</span>
                <span className="text-sm font-medium">{gap.noNumber === 1 ? "student has" : "students have"} no parent number</span>
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <i className="block h-full rounded-full" style={{ width: `${Math.max(2, (gap.noNumber / gap.students) * 100)}%`, background: WARN }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {formatMetricPct(gap.noNumber, gap.students)} of the {n(gap.students)} students in the Monthly Statement of {dmy(gap.date)}.
              </p>
            </div>
          )}
          {sum.noNumber > 0 && (
            <button type="button" onClick={() => setListOpen(true)}
              className="flex w-full items-baseline justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-amber-100/60">
              <span className="font-medium">Students Without a Parent Number</span>
              <span className="flex items-center gap-1 font-semibold tabular-nums text-amber-700 underline-offset-2 hover:underline">
                {n(sum.noNumber)}<ChevronRight className="h-3.5 w-3.5 self-center" />
              </span>
            </button>
          )}
          <p className="flex items-start gap-2 rounded-lg bg-background px-3 py-2.5 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              Add the parent / guardian mobile number to the student&apos;s record (College Office &gt; Students).
              {!parentsOnly && " These students have no mobile number of their own either."}
            </span>
          </p>
        </div>
      )}
      {listOpen && <MissingNumbersDialog month={month} alerts={sum.noNumber} onClose={() => setListOpen(false)} />}
    </Panel>
  );
}

interface MissingStudent {
  id: string; rollNumber: string; name: string; classLine: string; department: string;
  alerts: number; dates: string[]; hasNumberNow: boolean;
}

/** The students behind "Alerts not sent": Regd. No, name, class and department (api/college/whatsapp/missing-numbers). */
function MissingNumbersDialog({ month, alerts, onClose }: { month: string; alerts: number; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["college-wa-missing", month], staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch(`/api/college/whatsapp/missing-numbers?month=${encodeURIComponent(month)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      return d as { students: MissingStudent[]; unlisted: number };
    },
  });
  const list = q.data?.students ?? [];
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>Students Without a Parent Number</DialogTitle>
          <DialogDescription>
            {n(alerts)} {alerts === 1 ? "alert" : "alerts"} not sent in {monthLabel(month)}
            {q.data ? ` · ${n(list.length)} ${list.length === 1 ? "student" : "students"}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto">
          {q.isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading...</p>
          ) : q.isError ? (
            <p className="py-8 text-center text-sm text-destructive">Unable to load the students. {(q.error as Error).message}</p>
          ) : list.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No students to show.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background"><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-2 py-2 font-medium">Regd. No</th>
                <th className="px-2 py-2 font-medium">Name</th>
                <th className="px-2 py-2 font-medium">Course and Year</th>
                <th className="px-2 py-2 text-right font-medium">Alerts Not Sent</th>
              </tr></thead>
              <tbody className="divide-y">
                {list.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="px-2 py-2 font-mono text-xs">{s.rollNumber || "-"}</td>
                    <td className="px-2 py-2">
                      {s.name}
                      {s.hasNumberNow && <span className="ml-1.5"><Tag tone="good">Number Added</Tag></span>}
                    </td>
                    <td className="px-2 py-2">
                      <span className="block">{s.classLine || "-"}</span>
                      {s.department && <span className="block text-xs text-muted-foreground">{s.department}</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums" title={s.dates.map(dmy).join(", ")}>{n(s.alerts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(q.data?.unlisted ?? 0) > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {n(q.data!.unlisted)} {q.data!.unlisted === 1 ? "alert" : "alerts"} from older runs did not record which students they missed.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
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
