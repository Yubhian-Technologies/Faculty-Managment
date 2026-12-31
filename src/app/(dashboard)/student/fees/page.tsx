"use client";

import { useEffect, useState } from "react";
import { CreditCard, Loader2, Printer } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { printStudentFeeReceipt, type StudentFeeReceiptData } from "@/lib/pdf/studentFeeReceiptTemplate";
import { payStudentFeeOnline } from "@/components/payments/payOnline";
import { usePaymentTerms } from "@/components/payments/usePaymentTerms";
import { useAuth } from "@/hooks/useAuth";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { InstalmentState, ReleaseState } from "@/lib/fees/rules";
import { GovtInstalmentsTable, ReleaseBadge, releaseLine } from "@/components/fees/ReleaseStatus";

const MODE_LABEL: Record<string, string> = { CASH: "Cash", DD: "Demand Draft", UPI: "UPI", BANK: "Bank Transfer", CHEQUE: "Cheque", ONLINE: "Paid Online" };

// Student > Fees: my fee for each academic year - by fee head, the part the government pays the college (FR -
// fee reimbursement), concessions, what I pay, instalments with due dates (paid / due / overdue) - and my receipts to print.

interface Account {
  id: string; academicYear: string; courseName: string; batch: string; category: "A" | "B" | "SPOT"; funding: "FR" | "NFR";
  heads: { headId: string; name: string; amount: number; govt: number; concession: number; student: number }[]; gross: number;
  concessions: { amount: number; reason: string; headName: string | null }[]; concessionTotal: number; govtShare: number;
  studentShare: number; paid: number; balance: number; status: string; instalments: InstalmentState[]; minOnline: number;
  /** FR: the government's part released to the college so far (null = not FR). */
  release: ReleaseState | null;
  /** FR: the government's releases per government instalment. */
  govtInstalments: { instalment: number | null; released: number; receivedOn: string[] }[];
  /** A fee payment permission given by the HOD / College Office / Principal / VP (time to pay, or two payments). */
  permission: {
    kind: "EXTEND" | "SPLIT"; parts: { amount: number; date: string }[]; amount: number; reason: string; grantedBy: string;
    status: "ACTIVE" | "PART_PAID" | "MISSED" | "COMPLETED"; paidTowards: number; owed: number; next: { no: number; amount: number; date: string } | null;
  } | null;
}
type PendingPayment = { id: string; amount: number; createdAt: string; lastCheckedAt?: string | null };
type Receipt = StudentFeeReceiptData["receipt"] & { id: string; source: string; cancelled: boolean };
const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export default function StudentFeesPage() {
  const [d, setD] = useState<{ accounts: Account[]; receipts: Receipt[]; college: StudentFeeReceiptData["college"]; onlinePay?: boolean; pendingPayments?: PendingPayment[] } | null>(null);
  const [paying, setPaying] = useState<Account | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/college/student/me/fees")
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Unable to load your fees."); setD(j); })
      .catch((e: Error) => setError(e.message));
  }, []);
  // An online payment not yet confirmed (the UPI app never came back, or the page was closed): the server asks
  // CCAvenue itself on each load (at most every 15 s), so ask again every 5 s until it is settled - then the paid
  // amount, receipt and balance appear by themselves.
  const pendingCount = d?.pendingPayments?.length ?? 0;
  useEffect(() => {
    if (!pendingCount) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      fetch("/api/college/student/me/fees").then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!j) return;
          const before = pendingCount;
          setD(j);
          if ((j.pendingPayments?.length ?? 0) < before) toast({ variant: "success", title: "Payment confirmed. Your receipt is ready below." });
        })
        .catch(() => { /* offline - try again next time */ });
    }, 5_000);
    return () => window.clearInterval(t);
  }, [pendingCount]);
  const print = (r: Receipt) => d && printStudentFeeReceipt({ receipt: r, college: d.college }).catch((e: Error) => toast({ variant: "destructive", title: e.message }));

  return (
    <div className="space-y-6">
      <PageHeader title="Fee Details" description="View your fee structure for each academic year, payment due dates, and receipts." />
      {!!pendingCount && d?.pendingPayments?.map((p) => (
        <div key={p.id} className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
          <p>Online payment of <span className="font-semibold">{rupee(p.amount)}</span> is being confirmed with CCAvenue (order {p.id}). This page updates by itself. If you paid, do not pay again - the payment is not lost. If you did not complete it, it closes by itself.</p>
        </div>
      ))}
      {error ? <p className="text-sm text-destructive">{error}</p> : !d ? <div className="h-40 animate-pulse rounded-2xl bg-muted/40" /> : d.accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fee details are available at the moment.</p>
      ) : d.accounts.map((a) => {
        return (
          <Card key={a.id} className="rounded-2xl"><CardContent className="space-y-4 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">{a.academicYear} <span className="text-sm font-normal text-muted-foreground">· {a.courseName} · Batch {a.batch}</span></p>
              <div className="flex flex-wrap items-center gap-3">
              {d.onlinePay && a.balance > 0 && <Button size="sm" onClick={() => setPaying(a)}><CreditCard className="mr-1 h-4 w-4" />Pay Online</Button>}
              <p className="text-sm">{a.balance > 0
                ? <>Balance <span className="text-lg font-semibold tabular-nums">{rupee(a.balance)}</span></>
                : a.release
                  ? (a.studentShare > 0 ? <span className="font-semibold text-emerald-700 dark:text-emerald-300">Your part: Paid</span> : null)
                  : <span className="font-semibold text-emerald-700 dark:text-emerald-300">Fully paid</span>}</p>
              {a.release && <p className="flex items-center gap-1.5 text-sm">Government: <ReleaseBadge status={a.release.status} /></p>}
              </div>
            </div>
            {a.permission && <PermissionCard p={a.permission} />}
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="space-y-1 rounded-lg border p-3">
                {a.funding === "FR" && a.govtShare > 0 ? <>
                  {/* Worded like the admission letter: per FR-covered head, the fee fixed and what the student pays at admission (**). */}
                  {a.heads.map((l) => l.govt > 0 ? (
                    <div key={l.headId} className="space-y-1">
                      <p className="flex justify-between gap-3"><span>{l.name} fixed for the college / course</span><span className="tabular-nums">{rupee(l.amount)}</span></p>
                      <p className="flex justify-between gap-3"><span>{l.name} to be paid by you at the time of admission</span><span className="font-medium tabular-nums">{rupee(l.student)} **</span></p>
                    </div>
                  ) : <p key={l.headId} className="flex justify-between gap-3"><span>{l.name}</span><span className="tabular-nums">{rupee(l.amount)}</span></p>)}
                  {a.release && <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"><ReleaseBadge status={a.release.status} />{releaseLine(a.release)}</p>}
                </> : <>
                  {a.heads.map((l) => <p key={l.headId} className="flex justify-between"><span>{l.name}</span><span className="tabular-nums">{rupee(l.amount)}</span></p>)}
                  <p className="flex justify-between border-t pt-1 font-medium"><span>Fee</span><span className="tabular-nums">{rupee(a.gross)}</span></p>
                </>}
                {a.concessions.map((c, i) => <p key={i} className="flex justify-between text-muted-foreground"><span>Concession{c.headName ? ` (${c.headName})` : ""}</span><span className="tabular-nums">− {rupee(c.amount)}</span></p>)}
                {/* The student's own instalments (none when the government covers the whole fee), then what is due now. */}
                {a.studentShare > 0 && (
                  <div className="space-y-1 border-t pt-1">
                    {a.instalments.map((x) => (
                      <div key={x.no} className="flex items-baseline justify-between gap-3">
                        <span>{x.label}<span className={cn("block text-xs text-muted-foreground", x.overdue && "font-medium text-destructive")}>{x.dueDate ? `Due by ${dmy(x.dueDate)}` : "Due date not set yet"}{x.overdue ? " · Overdue" : ""}</span></span>
                        <span className="text-right tabular-nums">{rupee(x.amount)}<span className={cn("block text-xs", x.due ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-300")}>{x.due ? (x.paid ? `${rupee(x.due)} due` : "Not paid") : "Paid"}</span></span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="flex justify-between border-t pt-1 font-semibold"><span>{a.balance < 0 ? "Paid Extra" : "Total Due"}</span><span className={cn("tabular-nums", a.balance > 0 && "text-amber-700 dark:text-amber-300")}>{rupee(Math.abs(a.balance))}</span></p>
              </div>
              <div className="space-y-2">
                {a.category === "A" && a.funding === "FR" && a.govtShare > 0 && <FeeReimbursementNote account={a} />}
                {a.category === "A" && a.funding !== "FR" && (
                  <div className="rounded-lg border p-3 text-xs">
                    <p className="font-medium">Not under fee reimbursement (NFR)</p>
                    <p className="text-muted-foreground">You pay the full fee. The Scholarship Cell updates this if you come under fee reimbursement.</p>
                  </div>
                )}
              </div>
            </div>
          </CardContent></Card>
        );
      })}
      {d && d.receipts.length > 0 && (
        <Card className="rounded-2xl"><CardContent className="space-y-2 p-5">
          <p className="font-semibold">Receipts</p>
          <ul className="divide-y">{d.receipts.map((r) => (
            <li key={r.id} className={cn("flex flex-wrap items-center justify-between gap-2 py-2 text-sm", r.cancelled && "opacity-60")}>
              <span><span className="font-medium">{r.receiptNo}</span> · {rupee(r.amount)} · {dmy(r.paidOn)} · {MODE_LABEL[r.mode] ?? r.mode} · {r.academicYear}{r.cancelled ? " · cancelled" : ""}</span>
              <Button size="sm" variant="ghost" onClick={() => void print(r)}><Printer className="mr-1 h-4 w-4" />Print</Button>
            </li>
          ))}</ul>
        </CardContent></Card>
      )}
      {paying && <PayDialog account={paying} onClose={() => setPaying(null)} />}
    </div>
  );
}

function PayDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const next = account.instalments.find((x) => x.due > 0);
  const [amount, setAmount] = useState(String(account.minOnline));
  const [busy, setBusy] = useState(false);
  const n = Number(amount);
  const bad = !Number.isInteger(n) || n < account.minOnline || n > account.balance;
  const { user } = useAuth();
  const terms = usePaymentTerms(user?.collegeId);
  async function pay() {
    setBusy(true);
    try { await payStudentFeeOnline(account.id, n); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Pay {account.academicYear} Fees Online</DialogTitle>
          <DialogDescription>You go to CCAvenue to pay, then come back here. The receipt is made as soon as the payment goes through.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {account.permission?.next ? (
              account.minOnline !== account.balance && <Button size="sm" variant={n === account.minOnline ? "default" : "outline"} onClick={() => setAmount(String(account.minOnline))}>{account.permission.kind === "SPLIT" ? `Part ${account.permission.next.no}` : "Permitted amount"} {rupee(account.minOnline)}</Button>
            ) : next && next.due !== account.balance && <Button size="sm" variant={n === account.minOnline ? "default" : "outline"} onClick={() => setAmount(String(account.minOnline))}>{next.label} {rupee(account.minOnline)}</Button>}
            <Button size="sm" variant={n === account.balance ? "default" : "outline"} onClick={() => setAmount(String(account.balance))}>Full balance {rupee(account.balance)}</Button>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pay-amt">Amount (₹)</Label>
            <Input id="pay-amt" type="number" min={account.minOnline} max={account.balance} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
            <p className="text-xs text-muted-foreground">At least {rupee(account.minOnline)} ({account.permission?.next ? "the part due now under your fee permission" : "the instalment due now"}), at most {rupee(account.balance)}. CCAvenue may add its own convenience charge.</p>
          </div>
        </div>
        {terms.dialog}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={bad} onClick={() => terms.confirm(() => void pay())}>Pay {Number.isFinite(n) && n > 0 ? rupee(n) : ""}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The fee payment permission given to the student: the amount(s), the date(s), what is paid towards it. */
function PermissionCard({ p }: { p: NonNullable<Account["permission"]> }) {
  const cums = p.parts.map((_, i) => p.parts.slice(0, i + 1).reduce((n, x) => n + x.amount, 0));
  const missed = p.status === "MISSED";
  return (
    <div className={cn("rounded-lg border p-3 text-sm", missed ? "border-destructive/50 bg-destructive/5" : "border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/30")}>
      <p className="font-medium">{missed ? "Fee Permission - Date Missed" : p.kind === "SPLIT" ? "Fee Permission - Split Payment" : "Fee Permission - Extended Date"}</p>
      <ul className="mt-1 space-y-0.5">
        {p.parts.map((x, i) => {
          const paid = p.paidTowards >= cums[i];
          return (
            <li key={i} className={cn("tabular-nums", paid && "text-emerald-700 dark:text-emerald-300")}>
              {p.parts.length > 1 ? `Part ${i + 1}: ` : ""}{rupee(x.amount)} by {dmy(x.date)}{paid ? " - Paid" : ""}
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        {missed ? "The date has passed without full payment, so the amount is overdue again. Pay now or contact your HOD / College Office." : `Reason: ${p.reason}. Given by ${p.grantedBy}.`}
      </p>
    </div>
  );
}

/**
 * The fee reimbursement box beside the fee (the fee itself is worded like the admission letter on the left): the
 * government's release status (lib/fees/rules.ts releaseState) and the condition that an ineligible student pays the
 * whole fee.
 */
function FeeReimbursementNote({ account: a }: { account: Account }) {
  return (
    <div className="space-y-2 rounded-lg border p-3 text-xs">
      <p className="text-sm font-medium">** {a.heads.filter((h) => h.govt > 0).map((h) => h.name).join(", ")} exempted under the fee reimbursement category.</p>
      {a.release && (
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">Government reimbursement to the college: <ReleaseBadge status={a.release.status} /></p>
      )}
      <GovtInstalmentsTable rows={a.govtInstalments ?? []} />
      <p className="text-muted-foreground">
        Students of the SC / ST / BC / EWS / Disabled / Minority categories are considered for reimbursement of the tuition fee under the
        Post Matric Scholarships (RTF) scheme, subject to verification and the eligibility criteria prescribed by the Government of Andhra
        Pradesh from time to time. If you are declared not eligible for fee reimbursement at any point of time, you are liable to pay the
        total fee as prescribed by the competent authority.
      </p>
    </div>
  );
}
