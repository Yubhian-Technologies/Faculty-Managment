"use client";

import { useMemo, useState } from "react";
import { BellRing, Download } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { buildCsvText, cn, dmy, formatDateTime } from "@/lib/utils";
import { downloadCSV } from "@/lib/utils/csv";
import { api, errorText, rupees } from "@/components/examFees/client";
import type { ExamFeeDashboard as Dashboard, PendingStatus } from "@/lib/examFees/dashboard";

// Exam Cell > Exam Fees > one notification: the exam's dashboard (figures from lib/examFees/dashboard.ts).
// Headline counts, where every student stands, branch by branch (a row filters the pending list), payments per
// day, subject registrations and the pending students with Export and Send Reminder.

const STATUS_LABEL: Record<PendingStatus, string> = { NOT_STARTED: "Not Started", NOT_COMPLETED: "Payment Not Completed", BLOCKED: "Blocked" };
const STATUS_BADGE: Record<PendingStatus, "outline" | "pending" | "rejected"> = { NOT_STARTED: "outline", NOT_COMPLETED: "pending", BLOCKED: "rejected" };
const ALL = "__ALL__";
const LOW = 90;

const n0 = (v: number) => v.toLocaleString("en-IN");

export function ExamFeeDashboard({ d, title, open, remindUrl, lastRemindedAt, onReminded }: {
  d: Dashboard; title: string; open: boolean; remindUrl: string; lastRemindedAt: string | null; onReminded: () => Promise<void>;
}) {
  const [status, setStatus] = useState<PendingStatus | "">("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const t = d.totals;

  const shown = useMemo(() => d.pending.filter((p) => (!status || p.status === status) && (!branch || p.branch === branch)), [d.pending, status, branch]);
  const remindableCount = d.pending.filter((p) => p.status !== "BLOCKED").length;
  const maxDay = Math.max(1, ...d.days.map((x) => x.payments));
  const parts = [
    { key: "applied", label: "Applied", value: t.applied, cls: "bg-primary" },
    { key: "nc", label: "Payment Not Completed", value: t.notCompleted, cls: "bg-amber-400" },
    { key: "ns", label: "Not Started", value: t.notStarted, cls: "bg-muted-foreground/30" },
    { key: "bl", label: "Blocked", value: t.blocked, cls: "bg-destructive" },
  ];

  async function remind() {
    if (!window.confirm(`Send a reminder to ${remindableCount} students who have not paid yet?`)) return;
    setBusy(true);
    try {
      const out = await api<{ sent: number }>(remindUrl, "POST");
      toast({ variant: "success", title: `Reminder sent to ${out.sent} students.` });
      await onReminded();
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setBusy(false); }
  }

  function exportPending() {
    const csv = buildCsvText(shown.map((p) => ({
      roll: p.rollNumber, name: p.name, branch: p.branch, section: p.section, status: STATUS_LABEL[p.status] + (p.blockedReason ? `: ${p.blockedReason}` : ""),
      tried: p.lastTried ? formatDateTime(new Date(p.lastTried)) : "",
    })), [
      { key: "roll", header: "Regd. No" }, { key: "name", header: "Name" }, { key: "branch", header: "Branch" }, { key: "section", header: "Section" },
      { key: "status", header: "Status" }, { key: "tried", header: "Last Tried" },
    ]);
    downloadCSV(csv, `exam-fee-pending-${title.replace(/[^A-Za-z0-9]+/g, "-")}.csv`);
  }

  const tile = (label: string, value: string, note: string, tone = "text-muted-foreground") => (
    <Card><CardContent className="space-y-1 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className={cn("text-xs", tone)}>{note}</p>
    </CardContent></Card>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tile("Eligible Students", n0(t.eligible), "Students this notification is for")}
        {tile("Applied", n0(t.applied), t.percent === null ? "-" : `${t.percent}% of eligible`, t.percent !== null && t.percent < LOW ? "text-amber-700" : "text-green-700")}
        {tile("Pending", n0(t.pending), `${n0(t.notStarted)} not started · ${n0(t.notCompleted)} not completed · ${n0(t.blocked)} blocked`, t.pending ? "text-amber-700" : undefined)}
        {tile("Collected", rupees(t.collected), t.lateFee ? `Includes late fee ${rupees(t.lateFee)} (${n0(t.latePayers)} students)` : "No late fee collected")}
        {tile("Refunds", n0(t.refunds), t.refunds ? rupees(t.refundedAmount) : "None")}
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle>Where Every Student Stands</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex h-7 overflow-hidden rounded-md border" role="img"
            aria-label={parts.map((p) => `${p.label} ${p.value}`).join(", ")}>
            {parts.filter((p) => p.value > 0).map((p) => <div key={p.key} className={p.cls} style={{ width: `${(p.value / Math.max(1, t.eligible)) * 100}%` }} />)}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {parts.map((p) => <span key={p.key} className="flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", p.cls)} />{p.label} <span className="font-semibold tabular-nums">{n0(p.value)}</span></span>)}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle>Branch Wise</CardTitle>
            <CardDescription>Select a branch to see its pending students. Below {LOW}% applied is marked amber.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-2 font-medium">Branch</th><th className="p-2 text-right font-medium">Eligible</th><th className="p-2 text-right font-medium">Applied</th>
                <th className="p-2 text-right font-medium">Pending</th><th className="p-2 text-right font-medium">Not Completed</th><th className="p-2 text-right font-medium">Blocked</th>
                <th className="w-40 p-2 font-medium">Applied %</th><th className="p-2 text-right font-medium">Collected</th>
              </tr></thead>
              <tbody>
                {d.branches.map((b) => {
                  const low = b.percent !== null && b.percent < LOW;
                  return (
                    <tr key={b.branch} className={cn("border-b hover:bg-muted", branch === b.branch && "bg-primary/10")}>
                      <td className="p-2"><button type="button" className="text-left font-medium hover:underline" onClick={() => setBranch(branch === b.branch ? "" : b.branch)}>{b.branch || "No branch"}</button></td>
                      <td className="p-2 text-right tabular-nums">{n0(b.eligible)}</td><td className="p-2 text-right tabular-nums">{n0(b.applied)}</td>
                      <td className={cn("p-2 text-right tabular-nums", low && "font-semibold text-amber-700")}>{n0(b.pending)}</td>
                      <td className="p-2 text-right tabular-nums">{n0(b.notCompleted)}</td><td className="p-2 text-right tabular-nums">{n0(b.blocked)}</td>
                      <td className="p-2"><div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 rounded-full bg-muted"><div className={cn("h-1.5 rounded-full", low ? "bg-amber-500" : "bg-primary")} style={{ width: `${b.percent ?? 0}%` }} /></div>
                        <span className="w-10 text-right tabular-nums">{b.percent === null ? "-" : `${b.percent}%`}</span>
                      </div></td>
                      <td className="p-2 text-right tabular-nums">{rupees(b.collected)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr className="font-semibold">
                <td className="p-2">Total</td><td className="p-2 text-right tabular-nums">{n0(t.eligible)}</td><td className="p-2 text-right tabular-nums">{n0(t.applied)}</td>
                <td className="p-2 text-right tabular-nums">{n0(t.pending)}</td><td className="p-2 text-right tabular-nums">{n0(t.notCompleted)}</td><td className="p-2 text-right tabular-nums">{n0(t.blocked)}</td>
                <td className="p-2">{t.percent === null ? "-" : `${t.percent}%`}</td><td className="p-2 text-right tabular-nums">{rupees(t.collected)}</td>
              </tr></tfoot>
            </table>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="pb-3"><CardTitle>Payments per Day</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {d.days.length === 0 ? <p className="text-sm text-muted-foreground">No payments yet.</p> : (
              <>
                <div className="flex h-40 items-end gap-1 border-b" role="img" aria-label={d.days.map((x) => `${dmy(x.date)}: ${x.payments}`).join(", ")}>
                  {d.days.map((x) => (
                    <div key={x.date} title={`${dmy(x.date)}: ${x.payments}`} className={cn("min-w-[4px] flex-1 rounded-t-sm", x.late ? "bg-amber-400" : "bg-primary")} style={{ height: `${(x.payments / maxDay) * 100}%` }} />
                  ))}
                </div>
                <div className="flex justify-between text-xs text-muted-foreground"><span>{dmy(d.days[0].date)}</span><span>{dmy(d.days[d.days.length - 1].date)}</span></div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" />On Time {n0(d.days.filter((x) => !x.late).reduce((s, x) => s + x.payments, 0))}</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />With Late Fee {n0(d.days.filter((x) => x.late).reduce((s, x) => s + x.payments, 0))}</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Subject Wise Registrations</CardTitle>
          <CardDescription>How many students paid for each subject, for hall and paper counts.</CardDescription>
        </CardHeader>
        <CardContent className="max-h-[420px] overflow-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="sticky top-0 bg-card"><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="p-2 font-medium">Subject Code</th><th className="p-2 font-medium">Subject</th><th className="p-2 font-medium">Branches</th>
              <th className="p-2 text-right font-medium">Registered</th><th className="p-2 text-right font-medium">Fee Collected</th>
            </tr></thead>
            <tbody>{d.subjects.map((s) => (
              <tr key={s.subjectId} className="border-b">
                <td className="p-2">{s.code}</td><td className="p-2">{s.name}</td><td className="p-2 text-xs text-muted-foreground">{s.branches.length}</td>
                <td className="p-2 text-right tabular-nums">{n0(s.registered)}</td><td className="p-2 text-right tabular-nums">{rupees(s.collected)}</td>
              </tr>
            ))}</tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 pb-3">
          <div className="space-y-1">
            <CardTitle>Pending Students ({n0(t.pending)})</CardTitle>
            <CardDescription>
              Payment Not Completed = opened a payment that the bank or card did not finish; nothing was charged.
              {lastRemindedAt ? ` Last reminder: ${formatDateTime(new Date(lastRemindedAt))}.` : ""}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={exportPending} disabled={!shown.length}><Download className="mr-1 h-4 w-4" />Export Pending</Button>
            {open && <Button size="sm" onClick={() => void remind()} loading={busy} disabled={!remindableCount}><BellRing className="mr-1 h-4 w-4" />Send Reminder</Button>}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {([["", `All ${n0(t.pending)}`], ["NOT_STARTED", `Not Started ${n0(t.notStarted)}`], ["NOT_COMPLETED", `Not Completed ${n0(t.notCompleted)}`], ["BLOCKED", `Blocked ${n0(t.blocked)}`]] as [PendingStatus | "", string][]).map(([k, label]) => (
              <button key={k || "all"} type="button" onClick={() => setStatus(k)}
                className={cn("h-9 rounded-full border px-3 text-sm", status === k ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted")}>{label}</button>
            ))}
            <div className="w-56">
              <Select value={branch || ALL} onValueChange={(v) => setBranch(v === ALL ? "" : v)}>
                <SelectTrigger aria-label="Branch"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All Branches</SelectItem>
                  {d.branches.filter((b) => b.branch).map((b) => <SelectItem key={b.branch} value={b.branch}>{b.branch}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {shown.length === 0 ? <p className="text-sm text-muted-foreground">No pending students{branch || status ? " for this filter" : ""}.</p> : (
            <div className="max-h-[480px] overflow-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="sticky top-0 bg-card"><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="p-2 font-medium">Regd. No</th><th className="p-2 font-medium">Name</th><th className="p-2 font-medium">Branch</th>
                  <th className="p-2 font-medium">Section</th><th className="p-2 font-medium">Status</th><th className="p-2 font-medium">Last Tried</th>
                </tr></thead>
                <tbody>{shown.map((p) => (
                  <tr key={p.studentId} className="border-b">
                    <td className="p-2">{p.rollNumber}</td><td className="p-2">{p.name}</td><td className="p-2">{p.branch}</td><td className="p-2">{p.section}</td>
                    <td className="p-2"><Badge variant={STATUS_BADGE[p.status]}>{STATUS_LABEL[p.status]}{p.blockedReason ? `: ${p.blockedReason}` : ""}</Badge></td>
                    <td className="p-2 text-muted-foreground">{p.lastTried ? formatDateTime(new Date(p.lastTried)) : "-"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
