"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { payExamFeeOnline, printFeeReceipt } from "@/components/payments/payOnline";
import { usePaymentTerms } from "@/components/payments/usePaymentTerms";
import { useAuth } from "@/hooks/useAuth";
import { api, errorText, rupees } from "@/components/examFees/client";
import { cn, dmy } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";
import { groupSubjectRows } from "@/lib/subjects/subjectOrder";
import {
  daysLeftText, EXAM_TYPE_LABEL, examMonthLabel, feeSteps, LOW_ATTENDANCE_PERCENT, payBlocker,
} from "@/lib/examFees/studentView";
import type { studentNotifications } from "@/lib/examFees/server";

// The student's Exam Fees: per notification the last dates as steps (today's marked), attendance, the subjects to
// select (Select All; paid ones apart), the Exam Cell's declaration, and a payment summary that stays in view (a bar
// at the bottom on a phone, a side panel on a computer). The amounts are priced again on the server.

type Notice = Awaited<ReturnType<typeof studentNotifications>>[number];

const TINT = {
  info: "border-primary/20 bg-primary/10 text-primary",
  ok: "border-green-200 bg-green-50 text-green-800",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  bad: "border-red-200 bg-red-50 text-red-800",
  none: "border-border text-muted-foreground",
};

export default function StudentExamFeesPage() {
  const [data, setData] = useState<{ notifications: Notice[]; onlinePay: boolean } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ notifications: Notice[]; onlinePay: boolean }>("/api/college/student/me/exam-fees").then(setData).catch((e) => setError(errorText(e))), []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader title="Exam Fees" description="Select your subjects and pay the examination fee by the due date." />
      {error && <p className="text-sm text-muted-foreground">{error}</p>}
      {!error && !data && <div className="h-48 animate-pulse rounded-xl bg-muted" />}
      {data?.notifications.length === 0 && <p className="text-sm text-muted-foreground">No exam fee notifications for you.</p>}
      {data?.notifications.map((n) => <NoticeCard key={n.id} n={n} onlinePay={data.onlinePay} />)}
    </div>
  );
}

function Pill({ tone, children }: { tone: keyof typeof TINT; children: React.ReactNode }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium", TINT[tone])}>{children}</span>;
}

function NoticeCard({ n, onlinePay }: { n: Notice; onlinePay: boolean }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { user } = useAuth();
  const terms = usePaymentTerms(user?.collegeId);

  const unpaid = n.subjects.filter((s) => !s.paid);
  const paid = n.subjects.filter((s) => s.paid);
  const chosen = unpaid.filter((s) => ticked.includes(s.subjectId));
  const fees = chosen.reduce((t, s) => t + s.fee, 0);
  const total = chosen.length ? fees + n.fineDue : 0;
  const allTicked = unpaid.length > 0 && chosen.length === unpaid.length;
  const canSelect = n.open && unpaid.length > 0;
  const blocker = payBlocker(chosen.length, !!n.declaration, agreed);
  const att = new Map((n.attendance?.subjects ?? []).map((a) => [a.subjectId, a]));
  const pct = (p: number | null | undefined) => (p == null ? "-" : `${p.toFixed(1)}%`);
  const { steps, current, daysLeft } = feeSteps(n.lastDate, n.slabs, n.today);
  const allPaid = n.subjects.length > 0 && unpaid.length === 0;

  const status = n.blocked ? <Pill tone="bad">Blocked</Pill>
    : allPaid ? <Pill tone="ok">Paid</Pill>
    : !n.open ? <Pill tone="none">Closed</Pill>
    : current && current.fine > 0 ? <Pill tone="warn">Late Fee</Pill>
    : <Pill tone="ok">Open</Pill>;

  async function pay() {
    setBusy(true);
    try { await payExamFeeOnline(n.id, chosen.map((s) => s.subjectId), agreed); }
    catch (e) { toast({ variant: "destructive", title: errorText(e) }); setBusy(false); }
  }

  const payButton = (className?: string) => onlinePay
    ? <Button className={className} disabled={!!blocker} loading={busy} onClick={() => terms.confirm(() => void pay())}>{blocker ? "Pay" : `Pay ${rupees(total)}`}</Button>
    : <p className="text-sm text-muted-foreground">Online payment isn&apos;t available. Contact the Exam Cell.</p>;

  return (
    <Card>
      {/* What this notification is, and its last dates */}
      <section className="space-y-4 border-b p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight">{n.title}</h2>
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <span className="rounded-md border px-2 py-0.5">{EXAM_TYPE_LABEL[n.examType] ?? n.examType}</span>
              <span className="rounded-md border px-2 py-0.5">Exam: {examMonthLabel(n.examMonth)}</span>
              <span className="rounded-md border px-2 py-0.5">Semester {semLabel(n.semester, n.year)}</span>
            </div>
            {n.circular && (
              <a href={n.circular.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 text-sm font-medium text-primary hover:bg-muted">
                <FileText className="h-4 w-4" aria-hidden="true" />View Circular
              </a>
            )}
          </div>
          {status}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Last Dates</p>
          <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s) => (
              <li key={s.until} className={cn("rounded-md border px-3 py-2", s.state === "current" ? TINT.info : s.state === "past" && "text-muted-foreground")}>
                <p className="text-xs">Till {dmy(s.until)}{s.state === "current" ? ` · ${daysLeftText(daysLeft)}` : s.state === "past" ? " · Over" : ""}</p>
                <p className="text-sm font-semibold">{s.fine === 0 ? "No late fee" : `+ ${rupees(s.fine)} late fee`}</p>
              </li>
            ))}
            <li className={cn("rounded-md border px-3 py-2", current ? "text-muted-foreground" : TINT.none)}>
              <p className="text-xs">After {dmy(steps[steps.length - 1].until)}</p>
              <p className="text-sm font-semibold">Payment closes</p>
            </li>
          </ol>
        </div>

        {n.blocked && <p className={cn("rounded-md border px-3 py-2 text-sm", TINT.bad)}>Payment is blocked by the Exam Cell: {n.blocked}. Contact the Exam Cell to clear it.</p>}
        {current && current.fine > 0 && n.open && (
          <p className={cn("rounded-md border px-3 py-2 text-sm", TINT.warn)}>A late fee of {rupees(current.fine)} applies till {dmy(current.until)}.</p>
        )}

        {n.attendance && (
          <div className="flex items-center gap-4 border-t pt-4">
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-medium">Your Attendance in These Subjects</p>
              <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Attendance" aria-valuenow={Math.round(n.attendance.total.percent ?? 0)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-primary" style={{ width: `${Math.min(100, n.attendance.total.percent ?? 0)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {n.attendance.total.attended} of {n.attendance.total.held} classes, {dmy(n.attendance.from)} to {dmy(n.attendance.to)}. Shown for your information.
              </p>
            </div>
            <p className="text-2xl font-semibold tabular-nums">{pct(n.attendance.total.percent)}</p>
          </div>
        )}

        {n.instructions && (
          <details className="border-t pt-4">
            <summary className="cursor-pointer text-sm font-medium">Exam Cell Instructions</summary>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{n.instructions}</p>
          </details>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Subjects */}
        <section className="min-w-0 lg:border-r">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-6">
            <h3 className="text-base font-medium">{canSelect ? "Select Subjects" : "Subjects"}</h3>
            {canSelect && unpaid.length > 1 && (
              <Button size="sm" variant="outline" onClick={() => setTicked(allTicked ? [] : unpaid.map((s) => s.subjectId))}>
                {allTicked ? "Clear All" : `Select All (${unpaid.length})`}
              </Button>
            )}
          </div>
          {n.subjects.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground sm:px-6">No subjects found. Contact the Exam Cell.</p>}
          {groupSubjectRows(unpaid, (x) => x).map((group) => (
            <div key={group.label}>
              <h4 className="border-b bg-muted/40 px-4 py-2 text-sm font-semibold sm:px-6">{group.label}</h4>
              <ul className="divide-y border-b last:border-b-0">
                {group.rows.map((s) => {
                  const a = att.get(s.subjectId);
                  const low = a?.percent != null && a.percent < LOW_ATTENDANCE_PERCENT;
                  return (
                    <li key={s.subjectId}>
                      <label className={cn("flex items-start gap-3 px-4 py-3 sm:px-6", canSelect && "cursor-pointer hover:bg-accent")}>
                        <Checkbox className="mt-0.5" checked={ticked.includes(s.subjectId)} disabled={!canSelect}
                          onCheckedChange={(v) => setTicked((cur) => (v ? [...cur, s.subjectId] : cur.filter((x) => x !== s.subjectId)))} />
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="block text-sm"><span className="font-semibold">{s.code}</span> {s.name}</span>
                          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {a && <span className="tabular-nums">Attendance {a.attended}/{a.held} · {pct(a.percent)}</span>}
                            {low && <Pill tone="warn">Below {LOW_ATTENDANCE_PERCENT}%</Pill>}
                            {s.elective && <span className="rounded-md border px-1.5 py-0.5">Elective</span>}
                          </span>
                        </span>
                        <span className="text-sm font-medium tabular-nums">{rupees(s.fee)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {paid.length > 0 && (
            <div className="space-y-2 border-t bg-muted/50 px-4 py-3 sm:px-6">
              <p className="text-xs font-medium text-muted-foreground">Already Paid</p>
              {groupSubjectRows(paid, (x) => x).map((group) => (
                <div key={group.label} className="space-y-2">
                  <h4 className="text-sm font-semibold">{group.label}</h4>
                  {group.rows.map((s) => (
                    <div key={s.subjectId} className="flex items-center gap-3 text-sm">
                      <Check className="h-4 w-4 shrink-0 text-green-700" aria-hidden="true" />
                      <span className="min-w-0 flex-1"><span className="font-semibold">{s.code}</span> {s.name}</span>
                      <span className="tabular-nums text-muted-foreground">{rupees(s.fee)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Payment: declaration, summary, receipts */}
        <aside className="space-y-4 border-t p-4 sm:p-6 lg:border-t-0">
          {canSelect && (
            <>
              <h3 className="hidden text-base font-medium lg:block">Payment</h3>
              <div className="hidden space-y-2 text-sm tabular-nums lg:block">
                <div className="flex justify-between"><span className="text-muted-foreground">{chosen.length} subject{chosen.length === 1 ? "" : "s"}</span><span>{rupees(fees)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Late fee</span><span>{rupees(chosen.length ? n.fineDue : 0)}</span></div>
                <div className="flex justify-between border-t pt-2 text-lg font-semibold"><span>Total</span><span>{rupees(total)}</span></div>
              </div>
              {n.declaration && (
                <div className="space-y-2 lg:border-t lg:pt-4">
                  <p className="text-xs font-medium text-muted-foreground">Declaration</p>
                  <label className="flex cursor-pointer items-start gap-3 text-sm">
                    <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} aria-label="I agree to the declaration" />
                    <span className="whitespace-pre-wrap leading-relaxed">{n.declaration}</span>
                  </label>
                </div>
              )}
              <div className="hidden space-y-2 lg:block">
                {payButton("w-full")}
                <p className="text-xs text-muted-foreground">{blocker || "You will pay securely on CCAvenue. Your receipt shows here after payment."}</p>
              </div>
            </>
          )}
          {n.receipts.length > 0 && (
            <div className={cn("space-y-2", canSelect && "border-t pt-4")}>
              <p className="text-xs font-medium text-muted-foreground">Receipts</p>
              {n.receipts.map((r) => (
                <div key={r.paymentId} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium">{r.receiptNo}</span>
                    <span className="text-xs text-muted-foreground">{rupees(r.amount)} · {dmy(r.at.slice(0, 10))}{r.refunded ? " · Refunded" : ""}</span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => void printFeeReceipt(`/api/college/payments/my/${encodeURIComponent(r.paymentId)}/receipt`).catch((e: unknown) => toast({ variant: "destructive", title: errorText(e) }))}>Receipt</Button>
                </div>
              ))}
            </div>
          )}
          {!canSelect && n.receipts.length === 0 && (
            <p className="text-sm text-muted-foreground">{n.open ? "Nothing to pay." : "No payment made."}</p>
          )}
        </aside>
      </div>

      {/* Phone: the total and Pay stay at the bottom of the screen while this notification is in view. */}
      {canSelect && (
        <div className="sticky bottom-0 space-y-2 rounded-b-xl border-t bg-background p-4 lg:hidden">
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            <span>{chosen.length} subject{chosen.length === 1 ? "" : "s"} · {rupees(fees)}</span>
            <span>Late fee {rupees(chosen.length ? n.fineDue : 0)}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Total</p>
              <p className="text-2xl font-semibold tabular-nums">{rupees(total)}</p>
            </div>
            {payButton("min-h-12 px-6")}
          </div>
          <p className="text-xs text-muted-foreground">{blocker || "You will pay securely on CCAvenue. Your receipt shows here after payment."}</p>
        </div>
      )}
      {terms.dialog}
    </Card>
  );
}
