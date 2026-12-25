"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PAYMENT_STATUS_LABEL, printFeeReceipt } from "@/components/payments/payOnline";
import { toast } from "@/hooks/useToast";
import type { Payment } from "@/types";

// One online payment - where CCAvenue sends the student back after paying.
export default function StudentPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [p, setP] = useState<Payment | null | undefined>(undefined);
  const [canCheck, setCanCheck] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    fetch("/api/college/payments/my").then((r) => r.json() as Promise<{ payments?: Payment[]; canCheck?: boolean }>)
      .then((d) => { setP((d.payments ?? []).find((x) => x.id === id) ?? null); setCanCheck(!!d.canCheck); }).catch(() => setP(null));
  }, [id]);
  // A UPI app often never brings the browser back with CCAvenue's answer: while the payment is still open, ask again
  // every 5 seconds (the server confirms it with CCAvenue itself, at most every 15 s) for up to 2 hours.
  const [openedAt] = useState(() => Date.now());
  const pending = p?.status === "INITIATED" && openedAt - Date.parse(p.createdAt) < 2 * 3600_000;
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      fetch("/api/college/payments/my").then((r) => (r.ok ? (r.json() as Promise<{ payments?: Payment[] }>) : null))
        .then((d) => { const x = d?.payments?.find((y) => y.id === id); if (x && x.status !== "INITIATED") setP(x); })
        .catch(() => { /* offline - try again next time */ });
    }, 5_000);
    return () => window.clearInterval(t);
  }, [pending, id]);
  async function checkAgain() {
    setChecking(true);
    try {
      const res = await fetch(`/api/college/payments/my/${encodeURIComponent(id)}/check`, { method: "POST" });
      const d = (await res.json()) as { payment?: Payment; changed?: boolean; error?: string };
      if (!res.ok || !d.payment) throw new Error(d.error ?? "Unable to check");
      setP(d.payment);
      toast({ variant: d.changed ? "success" : "default", title: d.changed ? "Updated from CCAvenue" : "No change yet - CCAvenue hasn't confirmed it" });
    } catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to check" }); }
    finally { setChecking(false); }
  }

  if (p === undefined) return <div className="h-48 max-w-xl animate-pulse rounded-lg bg-muted" />;
  if (p === null) return <p className="text-sm text-muted-foreground">Payment not found. <Link href="/student/payments" className="text-primary underline">My payments</Link></p>;
  const ok = p.status === "SUCCESS" || p.status === "REFUNDED" || p.status === "PARTIALLY_REFUNDED";
  const Icon = ok ? CheckCircle2 : p.status === "INITIATED" ? Clock : XCircle;
  const rows: [string, string | undefined][] = [
    ["For", p.purpose.label], ["Amount", `₹${p.amount}`],
    ...(p.receiptNo ? [["Receipt no.", p.receiptNo] as [string, string]] : []), ["Order no.", p.id], ["CCAvenue ref", p.trackingId], ["Bank ref", p.bankRefNo],
    ["Paid by", p.paymentMode], ["Date", new Date(p.settledAt ?? p.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })],
    ...(p.refundedAmount ? [["Refunded", `₹${p.refundedAmount}`] as [string, string]] : []),
  ];
  return (
    <div className="max-w-xl space-y-4">
      <Card><CardContent className="space-y-4 p-6">
        <div className="flex items-center gap-3">
          <Icon className={`h-8 w-8 ${ok ? "text-emerald-600" : p.status === "INITIATED" ? "text-muted-foreground" : "text-red-600"}`} />
          <div>
            <p className="text-lg font-semibold">{ok ? "Payment successful" : p.status === "ABORTED" ? "Payment cancelled" : p.status === "INITIATED" ? (pending ? "Confirming your payment" : "Payment not completed") : "Payment failed"}</p>
            <p className="text-sm text-muted-foreground">{PAYMENT_STATUS_LABEL[p.status]}{!ok && p.failureMessage ? ` · ${p.failureMessage}` : ""}</p>
          </div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-medium break-all">{v}</dd></div>)}
        </dl>
        {pending && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Checking with CCAvenue - this page updates by itself. If you paid, do not pay again: the payment is not lost and shows here as soon as CCAvenue confirms it.</p>}
        {!ok && !pending && <p className="text-xs text-muted-foreground">No money is taken for a failed or cancelled payment. If your bank shows a debit, the bank reverses it, or the Accounts office checks it.</p>}
      </CardContent></Card>
      <div className="flex gap-2">
        {p.purpose.kind === "FEE"
          ? <Button asChild><Link href="/student/fees">Back to fees</Link></Button>
          : p.purpose.kind === "EXAM"
            ? <Button asChild><Link href="/student/exam-fees">Back to Exam Fees</Link></Button>
            : <Button asChild><Link href="/student/certificates">Back to certificates</Link></Button>}
        <Button asChild variant="outline"><Link href="/student/payments">My payments</Link></Button>
        {ok && <Button variant="outline" onClick={() => void printFeeReceipt(`/api/college/payments/my/${encodeURIComponent(p.id)}/receipt`).catch((e: unknown) => toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to print" }))}>Print receipt</Button>}
        {!ok && canCheck && <Button variant="outline" onClick={() => void checkAgain()} loading={checking}>Check again</Button>}
      </div>
    </div>
  );
}
