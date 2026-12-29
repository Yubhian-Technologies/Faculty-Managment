"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { payExamFeeOnline, printFeeReceipt } from "@/components/payments/payOnline";
import { api, errorText, rupees } from "@/components/examFees/client";
import { dmy } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";
import type { studentNotifications } from "@/lib/examFees/server";

type Notice = Awaited<ReturnType<typeof studentNotifications>>[number];

export default function StudentExamFeesPage() {
  const [data, setData] = useState<{ notifications: Notice[]; onlinePay: boolean } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ notifications: Notice[]; onlinePay: boolean }>("/api/college/student/me/exam-fees").then(setData).catch((e) => setError(errorText(e))), []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Exam Fees" description="Select your subjects and pay the exam fee before the last date." />
      {error && <p className="text-sm text-muted-foreground">{error}</p>}
      {!error && !data && <div className="h-48 animate-pulse rounded-lg bg-muted" />}
      {data?.notifications.length === 0 && <p className="text-sm text-muted-foreground">No exam fee notifications for you.</p>}
      {data?.notifications.map((n) => <NoticeCard key={n.id} n={n} onlinePay={data.onlinePay} />)}
    </div>
  );
}

function NoticeCard({ n, onlinePay }: { n: Notice; onlinePay: boolean }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // The Exam Cell's declaration: ticked before Pay works (the server checks it again).
  const [agreed, setAgreed] = useState(false);
  const chosen = n.subjects.filter((s) => !s.paid && ticked.includes(s.subjectId));
  const fees = chosen.reduce((t, s) => t + s.fee, 0);
  const total = chosen.length ? fees + n.fineDue : 0;
  const att = new Map((n.attendance?.subjects ?? []).map((a) => [a.subjectId, a]));
  const pctText = (p: number | null) => (p == null ? "-" : `${p.toFixed(2)}%`);

  async function pay() {
    setBusy(true);
    try { await payExamFeeOnline(n.id, chosen.map((s) => s.subjectId), agreed); }
    catch (e) { toast({ variant: "destructive", title: errorText(e) }); setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{n.title}</CardTitle>
          <Badge variant="outline">{n.open ? "Open" : "Closed"}</Badge>
        </div>
        <CardDescription>
          Semester {semLabel(n.semester, n.year)} · pay by {dmy(n.lastDate)}
          {n.slabs.map((s) => ` · up to ${dmy(s.lastDate)} with ${rupees(s.fine)} fine`).join("")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {n.instructions && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{n.instructions}</p>}
        {n.blocked && <p className="text-sm text-destructive">Payment is blocked by the Exam Cell: {n.blocked}</p>}
        {n.subjects.length === 0 && <p className="text-sm text-muted-foreground">No subjects found. Contact the Exam Cell.</p>}
        {n.attendance && (
          <p className="text-sm">
            Your attendance in these subjects ({dmy(n.attendance.from)} to {dmy(n.attendance.to)}):{" "}
            <span className="font-semibold">{pctText(n.attendance.total.percent)}</span>{" "}
            <span className="text-muted-foreground">({n.attendance.total.attended} of {n.attendance.total.held} classes)</span>
          </p>
        )}
        <div className="divide-y">
          {n.subjects.map((s) => (
            <label key={s.subjectId} className="flex items-center gap-3 py-2 text-sm">
              <Checkbox checked={s.paid || ticked.includes(s.subjectId)} disabled={s.paid || !n.open}
                onCheckedChange={(v) => setTicked((cur) => (v ? [...cur, s.subjectId] : cur.filter((x) => x !== s.subjectId)))} />
              <span className="flex-1"><span className="font-medium">{s.code}</span> {s.name}{s.elective && <span className="ml-1 text-xs text-muted-foreground">(Elective)</span>}</span>
              {n.attendance && (
                <span className="w-32 text-right text-xs text-muted-foreground" title="Classes attended of classes held">
                  {att.get(s.subjectId)?.attended ?? 0}/{att.get(s.subjectId)?.held ?? 0} · {pctText(att.get(s.subjectId)?.percent ?? null)}
                </span>
              )}
              {s.paid && <Badge variant="outline">Paid</Badge>}
              <span className="w-20 text-right">{rupees(s.fee)}</span>
            </label>
          ))}
        </div>
        {n.open && n.subjects.some((s) => !s.paid) && n.declaration && (
          <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
            <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} aria-label="I agree to the declaration" />
            <span className="whitespace-pre-wrap">{n.declaration}</span>
          </label>
        )}
        {n.open && n.subjects.some((s) => !s.paid) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div className="text-sm">
              <p>{chosen.length} subject{chosen.length === 1 ? "" : "s"} · {rupees(fees)}{chosen.length && n.fineDue ? ` + late fee ${rupees(n.fineDue)}` : ""}</p>
              <p className="text-base font-semibold">Total {rupees(total)}</p>
            </div>
            {onlinePay
              ? (
                <div className="flex flex-col items-end gap-1">
                  <Button disabled={!chosen.length || (!!n.declaration && !agreed)} loading={busy} onClick={() => void pay()}>Pay {rupees(total)}</Button>
                  {n.declaration && !agreed && chosen.length > 0 && <p className="text-xs text-muted-foreground">Tick the declaration to pay.</p>}
                </div>
              )
              : <p className="text-sm text-muted-foreground">Online payment isn&apos;t available. Contact the Exam Cell.</p>}
          </div>
        )}
        {n.receipts.length > 0 && (
          <div className="space-y-1 border-t pt-3">
            {n.receipts.map((r) => (
              <div key={r.paymentId} className="flex items-center justify-between gap-2 text-sm">
                <span>{r.receiptNo} · {rupees(r.amount)} · {dmy(r.at.slice(0, 10))}{r.refunded ? " · Refunded" : ""}</span>
                <Button size="sm" variant="outline" onClick={() => void printFeeReceipt(`/api/college/payments/my/${encodeURIComponent(r.paymentId)}/receipt`).catch((e: unknown) => toast({ variant: "destructive", title: errorText(e) }))}>Receipt</Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
