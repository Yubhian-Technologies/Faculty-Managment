"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getReceiptHTML } from "@/lib/pdf/receiptTemplate";
import type { Receipt } from "@/lib/eventRequests/types";
import { fetchBillHeader } from "./api";

// The receipt drawn like the printed one (lib/pdf/receiptTemplate.ts), with a PDF download. The preview and the PDF are the same HTML.

export function ReceiptView({ receipt, collegeName }: { receipt: Receipt; collegeName: string }) {
  const html = useMemo(() => getReceiptHTML(receipt, { collegeName }), [receipt, collegeName]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(260);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      await renderHtmlToPdf(html, `Receipt-${receipt.recipientName.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "Recipient"}.pdf`, { fitOnePage: true });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to download the receipt." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => void download()}><Download className="mr-1 h-3.5 w-3.5" />Download PDF</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <iframe ref={frame} title="Receipt" srcDoc={html} className="mx-auto block w-[210mm] max-w-none border-0 bg-white" style={{ height }}
          onLoad={() => { const h = frame.current?.contentDocument?.documentElement.scrollHeight; if (h) setHeight(h + 8); }} />
      </div>
    </div>
  );
}

/** "View Receipt" for a closed request: opens the receipt under the line (the college name is fetched when first opened). */
export function ReceiptLink({ receipt, label = "View Receipt" }: { receipt: Receipt; label?: string }) {
  const [open, setOpen] = useState(false);
  const [college, setCollege] = useState<string | null>(null);
  useEffect(() => {
    if (!open || college !== null) return;
    fetchBillHeader().then((h) => setCollege(h.collegeName)).catch(() => setCollege(""));
  }, [open, college]);
  return (
    <span className="inline-block">
      <button type="button" className="text-primary hover:underline" onClick={() => setOpen((v) => !v)}>{open ? "Hide Receipt" : label}</button>
      {open && college !== null && <span className="mt-2 block"><ReceiptView receipt={receipt} collegeName={college} /></span>}
    </span>
  );
}
