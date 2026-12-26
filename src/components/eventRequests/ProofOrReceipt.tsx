"use client";

import { useState } from "react";
import { GripVertical, Paperclip, Receipt as ReceiptIcon, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { receiptFrom } from "@/lib/eventRequests/travelBill";
import { ReceiptView } from "./ReceiptView";

// The proof of one bill line: the bill's file, or - when there is no bill - the college's receipt, filled in its place. A small
// "Use a receipt" bubble is dragged onto the upload box (or clicked) and the box turns into the receipt; "Use a bill instead"
// brings the upload back. An amount makes the proof mandatory; with no amount it is shown quietly as not needed. The receipt's
// amount is always the line's own amount, so it cannot disagree with the bill.

/** What is typed into a receipt: the amount is the line's, so it is not here. */
export interface ReceiptDraft { date: string; towards: string; recipientName: string }

const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function ProofOrReceipt({ label, needed, amount, towards, collegeName, proofUrl, receipt, onProof, onReceipt }: {
  label: string; needed: boolean; amount: number | undefined; towards: string; collegeName: string;
  proofUrl: string; receipt: ReceiptDraft | undefined;
  onProof: (url: string) => void; onReceipt: (r: ReceiptDraft | undefined) => void;
}) {
  const [over, setOver] = useState(false);
  const [view, setView] = useState<"fill" | "preview">("fill");
  const start = () => { setView("fill"); onProof(""); onReceipt({ date: istToday(), towards, recipientName: "" }); };

  if (!needed && !proofUrl && !receipt) {
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className="flex h-9 items-center gap-2 rounded-md border border-dashed bg-muted/20 px-3 text-xs text-muted-foreground">
          <Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate">Not needed until an amount is entered</span>
        </div>
      </div>
    );
  }

  if (receipt) {
    const done = receiptFrom(receipt, amount);
    const set = (patch: Partial<ReceiptDraft>) => onReceipt({ ...receipt, ...patch });
    return (
      <div className="overflow-hidden rounded-xl border border-primary/30 bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary"><ReceiptIcon className="h-4 w-4" /></span>
            <div>
              <p className="text-sm font-semibold">Receipt in place of the {label.toLowerCase()}<span className="text-destructive"> *</span></p>
              <p className="text-xs text-muted-foreground">Amount on the receipt: <span className="font-medium text-foreground">{amount ? inr(amount) : "enter the amount above first"}</span></p>
            </div>
          </div>
          <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" onClick={() => onReceipt(undefined)}><Undo2 className="h-3.5 w-3.5" />Use a bill instead</Button>
        </div>
        <div className="space-y-4 p-4">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="tablist" aria-label="Receipt view">
            {([["fill", "Fill Details"], ["preview", "Preview Receipt"]] as const).map(([k, text]) => (
              <Button key={k} type="button" role="tab" aria-selected={view === k} size="sm" variant={view === k ? "default" : "ghost"} onClick={() => setView(k)}>{text}</Button>
            ))}
          </div>
          {view === "fill" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_1fr_1fr]">
              <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Date</Label><Input type="date" value={receipt.date} onChange={(e) => set({ date: e.target.value })} /></div>
              <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Received By (Name)<span className="text-destructive"> *</span></Label><Input maxLength={100} value={receipt.recipientName} onChange={(e) => set({ recipientName: e.target.value })} /></div>
              <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Towards<span className="text-destructive"> *</span></Label><Input maxLength={200} value={receipt.towards} onChange={(e) => set({ towards: e.target.value })} /></div>
            </div>
          ) : done ? (
            <ReceiptView receipt={done} collegeName={collegeName} />
          ) : (
            <p className="rounded-lg border border-dashed py-8 text-center text-xs text-muted-foreground">Fill the name and purpose (and the amount above) to see the receipt.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-[minmax(0,1fr)_auto_14rem]">
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.getData("text/plain") === "fms-receipt") start(); }}
        className={`min-w-0 rounded-lg border-2 border-dashed p-2 transition-colors ${over ? "border-primary bg-primary/5" : "border-transparent"}`}
      >
        <DocumentUploadField label={label} required={needed} value={proofUrl || undefined} uploadEndpoint="/api/upload/event-doc" onUploaded={onProof} onRemoved={() => onProof("")} />
      </div>
      {!proofUrl && (
        <>
          <div className="flex items-center justify-center text-xs font-medium uppercase tracking-wide text-muted-foreground sm:flex-col sm:gap-2" aria-hidden>
            <span className="hidden h-full w-px bg-border sm:block" /><span>or</span><span className="hidden h-full w-px bg-border sm:block" />
          </div>
          <button type="button" draggable aria-label={`No bill for ${label}? Use a receipt`} onClick={start}
            onDragStart={(e) => { e.dataTransfer.setData("text/plain", "fms-receipt"); e.dataTransfer.effectAllowed = "move"; }}
            className="group flex cursor-grab items-center gap-3 rounded-xl border bg-card p-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary hover:shadow-md active:cursor-grabbing">
            <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground/60 group-hover:text-primary" />
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><ReceiptIcon className="h-4 w-4" /></span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">No bill? Use a receipt</span>
              <span className="block text-xs text-muted-foreground">Drag onto the upload box, or click</span>
            </span>
          </button>
        </>
      )}
    </div>
  );
}
