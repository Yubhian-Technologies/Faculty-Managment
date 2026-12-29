"use client";

import { use, useEffect, useState } from "react";
import { BadgeCheck, ShieldX } from "lucide-react";

// Public: the page the "Digitally Verified" QR on an exam fee receipt opens (lib/examFees/receiptVerify.ts). It
// confirms the college received the payment and shows only what the receipt prints.
interface Receipt {
  collegeName: string; receiptNo: string; paidAt: string; name: string; rollNumber: string; exam: string;
  subjects: string[]; fine: number; amount: number; refunded: number; status: "PAID" | "REFUNDED" | "PARTLY_REFUNDED";
}
interface Result { valid: boolean; receipt?: Receipt }

const dmy = (iso: string) => { const t = new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };
const rupee = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function VerifyReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [r, setR] = useState<Result | null>(null);
  useEffect(() => {
    fetch(`/api/public/receipt-verify/${encodeURIComponent(token)}`, { cache: "no-store" }).then((x) => x.json()).then(setR).catch(() => setR({ valid: false }));
  }, [token]);
  const p = r?.receipt;
  return (
    <main className="min-h-screen bg-muted/40 px-4 py-10 text-foreground">
      <div className="mx-auto max-w-lg rounded-xl border bg-card p-6">
        <h1 className="text-lg font-semibold">Exam Fee Receipt Verification</h1>
        {!r && <p className="mt-4 text-sm text-muted-foreground">Checking…</p>}
        {r && !p && <div className="mt-4 flex items-start gap-3 text-destructive"><ShieldX className="h-6 w-6 shrink-0" /><p className="text-sm">No exam fee receipt was issued with this code. It may have been mistyped, or the receipt is not genuine.</p></div>}
        {p && (
          <>
            {p.status === "REFUNDED"
              ? <div className="mt-4 flex items-start gap-2 font-medium text-destructive"><ShieldX className="h-6 w-6 shrink-0" />This receipt was issued by {p.collegeName}, but the fee was refunded. It is no longer valid.</div>
              : <div className="mt-4 flex items-start gap-2 font-medium text-emerald-700 dark:text-emerald-400"><BadgeCheck className="h-6 w-6 shrink-0" />Genuine receipt issued by {p.collegeName}</div>}
            <dl className="mt-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Receipt No</dt><dd className="font-medium break-words">{p.receiptNo}</dd>
              <dt className="text-muted-foreground">Date</dt><dd>{dmy(p.paidAt)}</dd>
              <dt className="text-muted-foreground">Student</dt><dd className="font-medium break-words">{p.name}</dd>
              <dt className="text-muted-foreground">Regd. No</dt><dd>{p.rollNumber}</dd>
              <dt className="text-muted-foreground">Exam</dt><dd className="break-words">{p.exam}</dd>
              <dt className="text-muted-foreground">Subjects</dt><dd><ul className="space-y-0.5">{p.subjects.map((s) => <li key={s} className="break-words">{s}</li>)}</ul></dd>
              {p.fine > 0 && <><dt className="text-muted-foreground">Late Fee</dt><dd>{rupee(p.fine)}</dd></>}
              <dt className="text-muted-foreground">Amount Paid</dt><dd className="font-medium">{rupee(p.amount)}</dd>
              {p.refunded > 0 && <><dt className="text-muted-foreground">Refunded</dt><dd className="text-destructive">{rupee(p.refunded)}</dd></>}
            </dl>
            <p className="mt-4 text-xs text-muted-foreground">Shown as recorded by the college now. For any question, contact the college&apos;s Exam Cell.</p>
          </>
        )}
      </div>
    </main>
  );
}
