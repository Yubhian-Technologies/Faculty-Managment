"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronDown, ChevronRight, Users } from "lucide-react";
import { Kpi, Panel, Tag } from "@/components/dashboard/DashboardParts";
import { dmy } from "@/lib/utils";
import { RunStatusDetail } from "./RunStatusDetail";

// HOD > WhatsApp Notifications > Dashboard: the AUTOMATIC messages to parents (scheduled by the College Admin) for this
// HOD's classes - the schedule, how many of their students each message reached, and who (api/college/hod/whatsapp/automatic).

export interface Schedule {
  kind: string; label: string; enabled: boolean; templateSet: boolean; time: string; day: number | null; dayOfMonth: number | null;
  minAbsentPeriods: number | null; days: number | null; threshold: number | null; lastRunDate: string | null;
}
interface Run {
  runId: string; kind: string; label: string; date: string; students: number; collegeRecipients: number | null; status: string | null;
  batchStatus: string | null; counts: Record<string, number> | null;
  classes: { label: string; count: number; students: { studentId: string; name: string; rollNumber: string; to: string[] }[] }[];
}
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const to12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

export function when(s: Schedule): string {
  const at = to12(s.time);
  if (s.kind === "LOW_ATTENDANCE") return `Every ${WEEKDAY[s.day ?? 1]} at ${at}, below ${s.threshold ?? 75}%`;
  if (s.kind === "MONTHLY_STATEMENT") return `Day ${s.dayOfMonth ?? 1} of each month at ${at}, every student`;
  if (s.kind === "CONSECUTIVE_ABSENCE") return `Daily at ${at}, absent ${s.days ?? 3}+ days in a row`;
  return `Daily at ${at}, absent in ${s.minAbsentPeriods ?? 1}+ period${(s.minAbsentPeriods ?? 1) === 1 ? "" : "s"}`;
}

export function AutomaticMessagesPanel() {
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["hod-wa", "automatic"], staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch("/api/college/hod/whatsapp/automatic");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      // The 30-day cut-off (IST date), worked out when the data loads.
      const since30 = new Date(Date.now() + 5.5 * 3600_000 - 30 * 86_400_000).toISOString().slice(0, 10);
      return { ...(d as { schedule: Schedule[]; runs: Run[]; recipients: string }), since30 };
    },
  });
  const runs = q.data?.runs ?? [];
  const last30 = runs.filter((r) => r.date >= (q.data?.since30 ?? ""));
  const sum = (kind: string) => last30.filter((r) => r.kind === kind).reduce((n, r) => n + r.students, 0);

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Users} label="Absence Alerts (30 Days)" value={q.data ? sum("ABSENT_TODAY") : "-"} sub="your students" loading={q.isLoading} error={q.isError} />
        <Kpi icon={Users} label="Consecutive Absence (30 Days)" value={q.data ? sum("CONSECUTIVE_ABSENCE") : "-"} sub="your students" loading={q.isLoading} error={q.isError} />
        <Kpi icon={Users} label="Low Attendance (30 Days)" value={q.data ? sum("LOW_ATTENDANCE") : "-"} sub="your students" loading={q.isLoading} error={q.isError} />
        <Kpi icon={Users} label="Monthly Statements (30 Days)" value={q.data ? sum("MONTHLY_STATEMENT") : "-"} sub="your students" loading={q.isLoading} error={q.isError} />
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

      <Panel title="Automatic Messages Sent" sub="Showing your classes for this month and last month. Select a message to check the delivery status of each student." loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()}>
        {q.data && (runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No automatic messages have reached your students yet.</p>
        ) : (
          <ul className="divide-y">
            {runs.map((r) => {
              const isOpen = open === r.runId;
              const c = r.counts ?? {};
              return (
                <li key={r.runId}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.runId)} className="flex w-full flex-wrap items-center justify-between gap-2 px-2 py-3 text-left text-sm hover:bg-muted/40">
                    <span className="flex min-w-0 items-center gap-2">
                      {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                      <span>
                        <span className="block font-medium">{r.label} · {dmy(r.date)}</span>
                        <span className="block text-xs text-muted-foreground">{r.students} of your students · {r.classes.map((x) => x.label).join(", ")}</span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {/* Same groups as the chips below: Delivered (not read yet), Read, Failed, Not Delivered Yet. */}
                      {r.counts ? <>College: {c.total_recipients ?? c.total ?? r.collegeRecipients ?? "-"} messages · {(c.delivered ?? 0) + (c.read ?? 0)} delivered · {c.read ?? 0} read · {c.failed ?? 0} failed{(c.pending ?? 0) > 0 ? ` · ${c.pending} not delivered yet` : ""}</> : r.collegeRecipients != null ? `College: ${r.collegeRecipients} messages` : null}
                      <Tag tone={r.status === "FAILED" ? "crit" : r.batchStatus === "completed" ? "good" : "warn"}>{r.status === "FAILED" ? "Failed" : r.batchStatus === "completed" ? "Completed" : r.batchStatus === "awaiting delivery" ? "Awaiting Delivery" : "Sending"}</Tag>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="space-y-3 px-8 pb-4">
                      <RunStatusDetail runId={r.runId} fallback={<>
                      {r.classes.map((cl) => (
                        <div key={cl.label}>
                          <p className="text-xs font-semibold text-muted-foreground">{cl.label} · {cl.count}</p>
                          <ul className="mt-1 grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-2">
                            {cl.students.map((s) => (
                              <li key={s.studentId} className="flex justify-between gap-2">
                                <span className="truncate">{s.name} <span className="text-xs text-muted-foreground">{s.rollNumber}</span></span>
                                <span className="shrink-0 font-mono text-xs text-muted-foreground">{s.to.join(", ")}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                      </>} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
      </Panel>
    </div>
  );
}
