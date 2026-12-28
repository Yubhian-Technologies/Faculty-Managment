"use client";

import { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getTravelBillHTML } from "@/lib/pdf/travelBillTemplate";
import { dmy } from "@/lib/utils";
import { OTHER_EXPENSES, type TravelBill } from "@/lib/eventRequests/types";
import { ReceiptLink } from "./ReceiptView";

// The Travelling Expenses Bill drawn exactly like the printed form (lib/pdf/travelBillTemplate.ts), with a PDF download.
// Used as the live preview while filling it and, read-only, by Accounts and the approvers on a closed external event;
// the preview and the downloaded PDF are the same HTML.

export function TravelBillView({ bill, date, tourDates }: { bill: TravelBill; /** YYYY-MM-DD: the bill's date (the day it is sent). */ date: string; tourDates?: string }) {
  const html = useMemo(() => getTravelBillHTML(bill, { date: dmy(date), tourDates }), [bill, date, tourDates]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(1100);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const name = bill.claimantName.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "Claimant";
      await renderHtmlToPdf(html, `Travelling-Expenses-Bill-${name}.pdf`, { fitOnePage: true });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to download the bill." });
    } finally {
      setBusy(false);
    }
  }

  const attachments: [string, string][] = [
    ...bill.journeys.flatMap((j, i) => (j.proofUrl ? [[`Journey ${i + 1} Ticket`, j.proofUrl] as [string, string]] : [])),
    ...(bill.stayProofUrl ? [["Stay Bills", bill.stayProofUrl] as [string, string]] : []),
    ...OTHER_EXPENSES.flatMap(([k, label]) => (bill.expenseProofs?.[k] ? [[label, bill.expenseProofs[k]!] as [string, string]] : [])),
  ];

  const receipts = [
    ...bill.journeys.flatMap((j, i) => (j.receipt ? [[`Journey ${i + 1} Receipt`, j.receipt] as const] : [])),
    ...(bill.stayReceipt ? [["Stay Receipt", bill.stayReceipt] as const] : []),
    ...OTHER_EXPENSES.flatMap(([k, label]) => (bill.expenseReceipts?.[k] ? [[`${label} Receipt`, bill.expenseReceipts[k]!] as const] : [])),
  ];

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => void download()}><Download className="mr-1 h-3.5 w-3.5" />Download PDF</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <iframe ref={frame} title="Travelling Expenses Bill" srcDoc={html} className="mx-auto block w-[210mm] max-w-none border-0 bg-white" style={{ height }}
          onLoad={() => { const h = frame.current?.contentDocument?.documentElement.scrollHeight; if (h) setHeight(h + 8); }} />
      </div>
      {receipts.length > 0 && (
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Receipts in place of bills:</span>
          {receipts.map(([label, r]) => <ReceiptLink key={label} receipt={r} label={label} />)}
        </div>
      )}
      {attachments.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Attached proofs:</span>
          {attachments.map(([label, url]) => <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{label}</a>)}
        </p>
      )}
    </div>
  );
}
