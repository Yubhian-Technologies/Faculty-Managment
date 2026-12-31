"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { PaymentTermsText } from "@/components/payments/PaymentTermsText";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { paymentTermsFor, paymentTermsPath } from "@/lib/payments/terms";

/**
 * Every Pay button goes through `confirm`: for a college with payment terms it first opens them, and the payment starts
 * only after the box is ticked (empty each time). A college without terms pays straight away. Render `dialog` once.
 */
export function usePaymentTerms(collegeId: string | null | undefined) {
  const terms = paymentTermsFor(collegeId);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [agreed, setAgreed] = useState(false);

  function confirm(pay: () => void) {
    if (!terms) return pay();
    setAgreed(false);
    setPending(() => pay);
  }

  const dialog = terms && pending ? (
    <Dialog open onOpenChange={(open) => { if (!open) setPending(null); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Terms and Conditions</DialogTitle>
          <DialogDescription>{terms.collegeName} - read and accept these to continue to payment.</DialogDescription>
        </DialogHeader>
        <div tabIndex={0} className="max-h-[45vh] overflow-y-auto rounded-md border p-4">
          <PaymentTermsText slug={terms.slug} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a href={terms.pdf} download={terms.downloadName} className="inline-flex items-center gap-2 font-medium text-primary underline underline-offset-2">
            <Download className="h-4 w-4" aria-hidden="true" />Download PDF
          </a>
          <a href={paymentTermsPath(terms)} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline underline-offset-2">Open in New Tab</a>
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} />
          <span>I have read and accept the Terms and Conditions.</span>
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPending(null)}>Cancel</Button>
          <Button disabled={!agreed} onClick={() => { setPending(null); pending(); }}>Continue to Payment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null;

  return { confirm, dialog };
}
