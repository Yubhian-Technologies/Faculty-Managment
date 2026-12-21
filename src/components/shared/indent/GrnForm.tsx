"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FileUpload } from "@/components/shared/FileUpload";
import { NumberAndDateField } from "@/components/shared/indent/NumberAndDateField";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { IndentGrnDetails, IndentGrnItem, IndentRequest } from "@/types";

interface GrnFormProps {
  request: IndentRequest;
  isSubmitting: boolean;
  onSubmit: (payload: { grnDetails: IndentGrnDetails; file: File | null }) => Promise<void>;
}

function makeInitialItems(request: IndentRequest): IndentGrnItem[] {
  if (request.grnDetails?.items?.length) {
    return request.grnDetails.items;
  }
  if (request.purchaseOrder?.items?.length) {
    return request.purchaseOrder.items.map((poIt, idx) => {
      const qty = Number(poIt.qty) || 0;
      const price = Number(poIt.rate) || 0;
      return {
        id: crypto.randomUUID(),
        sNo: idx + 1,
        itemCode: "",
        itemName: poIt.description,
        itemSpecification: poIt.itemSpecification,
        uom: poIt.uom || "Nos",
        dcQty: qty,
        receivedQty: qty,
        acceptedQty: qty,
        unitPrice: price,
        value: Math.round(qty * price * 100) / 100,
      };
    });
  }
  const list = (request.items ?? []).map((item, idx) => {
    const qty = Number(item.quantity) || 0;
    const price = Number(item.estimatedUnitPrice) || 0;
    return {
      id: crypto.randomUUID(),
      sNo: idx + 1,
      itemCode: "",
      itemName: item.description,
      itemSpecification: "",
      uom: "Nos",
      dcQty: qty,
      receivedQty: qty,
      acceptedQty: qty,
      unitPrice: price,
      value: Math.round(qty * price * 100) / 100,
    };
  });
  if (list.length > 0) return list;
  return [
    {
      id: crypto.randomUUID(),
      sNo: 1,
      itemCode: "",
      itemName: "",
      itemSpecification: "",
      uom: "Nos",
      dcQty: 1,
      receivedQty: 1,
      acceptedQty: 1,
      unitPrice: 0,
      value: 0,
    },
  ];
}

export function GrnForm({ request, isSubmitting, onSubmit }: GrnFormProps) {
  const existing = request.grnDetails;
  const po = request.purchaseOrder;
  const today = new Date().toISOString().slice(0, 10);
  const selectedQuote = (request.quotations ?? []).find((q) => q.id === request.selectedQuotationId);
  const defaultSupplier =
    existing?.supplierAddress ||
    po?.supplierAddress ||
    request.gatePassSupplierName ||
    selectedQuote?.vendorName ||
    "";
  const defaultReqNoAndDt =
    existing?.reqNoAndDt ||
    po?.reqNoWithDate ||
    `${request.id.slice(0, 8).toUpperCase()} / ${formatDate(request.createdAt)}`;

  const [grnNo, setGrnNo] = useState(existing?.grnNo ?? request.grnNumber ?? "");
  const [date, setDate] = useState(existing?.date || today);
  const [gpNo, setGpNo] = useState(existing?.gpNo ?? request.gatePassNumber ?? "");
  const [gpDt, setGpDt] = useState(existing?.gpDt ?? request.gatePassDispatchDate ?? "");
  const [lrNo, setLrNo] = useState(existing?.lrNo ?? "");
  const [invoiceNo, setInvoiceNo] = useState(existing?.invoiceNo ?? "");
  const [invoiceDt, setInvoiceDt] = useState(existing?.invoiceDt ?? "");
  const [reqNoAndDt, setReqNoAndDt] = useState(defaultReqNoAndDt);
  const [poNoAndDt, setPoNoAndDt] = useState(existing?.poNoAndDt ?? po?.pqNoWithDate ?? "");
  const [supplierAddress, setSupplierAddress] = useState(defaultSupplier);

  const [items, setItems] = useState<IndentGrnItem[]>(() => makeInitialItems(request));

  const [narration, setNarration] = useState(existing?.narration ?? request.grnMessage ?? "");
  const [discount, setDiscount] = useState<string>(String(existing?.discount ?? po?.discount ?? 0));
  const [sgst, setSgst] = useState<string>(String(existing?.sgst ?? po?.sgstAmount ?? 0));
  const [cgst, setCgst] = useState<string>(String(existing?.cgst ?? po?.cgstAmount ?? 0));
  const [igst, setIgst] = useState<string>(String(existing?.igst ?? po?.igstAmount ?? 0));
  const [otherCharges, setOtherCharges] = useState<string>(String(existing?.otherCharges ?? po?.otherCharges ?? 0));
  const [freight, setFreight] = useState<string>(String(existing?.freight ?? po?.freight ?? 0));
  const [roundoff, setRoundoff] = useState<string>(String(existing?.roundoff ?? 0));
  const [file, setFile] = useState<File | null>(null);

  const gross = Math.round(items.reduce((sum, it) => sum + (Number(it.value) || 0), 0) * 100) / 100;
  const num = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const grandTotal =
    Math.round(
      (gross -
        num(discount) +
        num(sgst) +
        num(cgst) +
        num(igst) +
        num(otherCharges) +
        num(freight) +
        num(roundoff)) *
        100
    ) / 100;

  function updateItem(id: string, patch: Partial<IndentGrnItem>) {
    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const merged = { ...row, ...patch };
        merged.value = Math.round((Number(merged.acceptedQty) || 0) * (Number(merged.unitPrice) || 0) * 100) / 100;
        return merged;
      })
    );
  }

  function addItem() {
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        sNo: prev.length + 1,
        itemCode: "",
        itemName: "",
        itemSpecification: "",
        uom: "Nos",
        dcQty: 1,
        receivedQty: 1,
        acceptedQty: 1,
        unitPrice: 0,
        value: 0,
      },
    ]);
  }

  function removeItem(id: string) {
    setItems((prev) =>
      prev
        .filter((row) => row.id !== id)
        .map((row, idx) => ({ ...row, sNo: idx + 1 }))
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validItems = items.filter((it) => it.itemName.trim().length > 0);
    if (!grnNo.trim()) {
      toast({ variant: "destructive", title: "Enter GRNNo" });
      return;
    }
    if (!date) {
      toast({ variant: "destructive", title: "Select GRN Date" });
      return;
    }
    if (validItems.length === 0) {
      toast({ variant: "destructive", title: "Add at least one item with Item Name" });
      return;
    }
    if (!narration.trim()) {
      toast({ variant: "destructive", title: "Enter Narration / verification note" });
      return;
    }

    await onSubmit({
      grnDetails: {
        lrNo: lrNo.trim(),
        gpNo: gpNo.trim(),
        gpDt,
        invoiceNo: invoiceNo.trim(),
        invoiceDt,
        supplierAddress: supplierAddress.trim(),
        grnNo: grnNo.trim(),
        date,
        reqNoAndDt: reqNoAndDt.trim(),
        poNoAndDt: poNoAndDt.trim(),
        items: validItems.map((it, idx) => ({ ...it, sNo: idx + 1 })),
        narration: narration.trim(),
        gross,
        discount: num(discount),
        sgst: num(sgst),
        cgst: num(cgst),
        igst: num(igst),
        otherCharges: num(otherCharges),
        freight: num(freight),
        roundoff: num(roundoff),
        grandTotal,
      },
      file,
    });
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      {/* Header / Reference Fields */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <Label className="text-xs">GRNNo <span className="text-destructive">*</span></Label>
          <Input value={grnNo} onChange={(e) => setGrnNo(e.target.value)} placeholder="e.g. GRN-2026-014" disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Date <span className="text-destructive">*</span></Label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">LRNo</Label>
          <Input value={lrNo} onChange={(e) => setLrNo(e.target.value)} placeholder="L.R. Number" disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">GPNo</Label>
          <Input value={gpNo} onChange={(e) => setGpNo(e.target.value)} placeholder="Gate Pass No." disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">GPDt</Label>
          <Input type="date" value={gpDt} onChange={(e) => setGpDt(e.target.value)} disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">InvoiceNo</Label>
          <Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="Invoice Number" disabled={isSubmitting} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">InvoiceDt</Label>
          <Input type="date" value={invoiceDt} onChange={(e) => setInvoiceDt(e.target.value)} disabled={isSubmitting} />
        </div>
        <NumberAndDateField
          label="ReqNo&Dt"
          value={reqNoAndDt}
          onChange={setReqNoAndDt}
          placeholder="Enter Req No"
          disabled={isSubmitting}
        />
        <NumberAndDateField
          label="PONo&Dt"
          value={poNoAndDt}
          onChange={setPoNoAndDt}
          placeholder="Enter PO No"
          disabled={isSubmitting}
        />
        <div className="space-y-1 sm:col-span-2 lg:col-span-3">
          <Label className="text-xs">Supplier Address</Label>
          <Textarea
            value={supplierAddress}
            onChange={(e) => setSupplierAddress(e.target.value)}
            placeholder="Supplier name and full address"
            rows={2}
            disabled={isSubmitting}
            className="text-sm"
          />
        </div>
      </div>

      {/* Line Items Table */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-semibold">GRN Item Details</Label>
          <Button type="button" size="sm" variant="outline" onClick={addItem} disabled={isSubmitting}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Add Row
          </Button>
        </div>

        <div className="overflow-x-auto rounded-md border bg-background">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 border-b text-left">
              <tr>
                <th className="p-2 w-12">SNo.</th>
                <th className="p-2 min-w-[95px]">Item Code</th>
                <th className="p-2 min-w-[150px]">Item Name *</th>
                <th className="p-2 min-w-[160px]">Item Specification</th>
                <th className="p-2 w-20">UOM</th>
                <th className="p-2 w-20">DCQty</th>
                <th className="p-2 w-24">ReceivedQty</th>
                <th className="p-2 w-24">Accepted Qty</th>
                <th className="p-2 w-24">UnitPrice</th>
                <th className="p-2 w-28 text-right">Value</th>
                <th className="p-2 w-9" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((row, idx) => (
                <tr key={row.id}>
                  <td className="p-1.5 text-center font-medium text-muted-foreground">{idx + 1}</td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.itemCode}
                      onChange={(e) => updateItem(row.id, { itemCode: e.target.value })}
                      placeholder="Code"
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.itemName}
                      onChange={(e) => updateItem(row.id, { itemName: e.target.value })}
                      placeholder="Item name"
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.itemSpecification}
                      onChange={(e) => updateItem(row.id, { itemSpecification: e.target.value })}
                      placeholder="Specification"
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.uom}
                      onChange={(e) => updateItem(row.id, { uom: e.target.value })}
                      placeholder="Nos"
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs"
                      value={row.dcQty}
                      onChange={(e) => updateItem(row.id, { dcQty: Number(e.target.value) || 0 })}
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs"
                      value={row.receivedQty}
                      onChange={(e) => updateItem(row.id, { receivedQty: Number(e.target.value) || 0 })}
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs"
                      value={row.acceptedQty}
                      onChange={(e) => updateItem(row.id, { acceptedQty: Number(e.target.value) || 0 })}
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 text-xs"
                      value={row.unitPrice}
                      onChange={(e) => updateItem(row.id, { unitPrice: Number(e.target.value) || 0 })}
                      disabled={isSubmitting}
                    />
                  </td>
                  <td className="p-1.5 text-right font-medium whitespace-nowrap">
                    {formatCurrency(row.value)}
                  </td>
                  <td className="p-1.5 text-center">
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeItem(row.id)}
                        disabled={isSubmitting}
                        className="text-muted-foreground hover:text-destructive p-1"
                        title="Remove row"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Narration, Taxes & Grand Total */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Narration <span className="text-destructive">*</span></Label>
            <Textarea
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Confirm items/work verified, accepted quantities, and remarks..."
              rows={4}
              disabled={isSubmitting}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Attachment (Optional PDF / Image)</Label>
            <FileUpload
              accept=".pdf,.jpg,.jpeg,.png"
              label="Attach signed GRN scan (optional)"
              onFileSelect={setFile}
              disabled={isSubmitting}
            />
          </div>
        </div>

        <div className="rounded-md border bg-muted/20 p-4 space-y-2.5 text-sm">
          <div className="flex items-center justify-between border-b pb-2">
            <span className="text-muted-foreground">Gross</span>
            <span className="font-semibold">{formatCurrency(gross)}</span>
          </div>
          {[
            { label: "Discount (-)", val: discount, set: setDiscount },
            { label: "SGST (+)", val: sgst, set: setSgst },
            { label: "CGST (+)", val: cgst, set: setCgst },
            { label: "IGST (+)", val: igst, set: setIgst },
            { label: "Other Charges (+)", val: otherCharges, set: setOtherCharges },
            { label: "Freight (+)", val: freight, set: setFreight },
            { label: "Roundoff (+/-)", val: roundoff, set: setRoundoff, allowNeg: true },
          ].map((f) => (
            <div key={f.label} className="flex items-center justify-between gap-4">
              <Label className="text-xs text-muted-foreground font-normal">{f.label}</Label>
              <Input
                type="number"
                step="0.01"
                min={f.allowNeg ? undefined : "0"}
                value={f.val}
                onChange={(e) => f.set(e.target.value)}
                disabled={isSubmitting}
                className="h-8 w-36 text-right text-xs bg-background"
              />
            </div>
          ))}
          <div className="flex items-center justify-between border-t pt-2.5 text-base font-bold">
            <span>Grand Total</span>
            <span className="text-emerald-700">{formatCurrency(grandTotal)}</span>
          </div>
        </div>
      </div>

      <Button type="submit" loading={isSubmitting}>
        Submit GRN to Principal / VP
      </Button>
    </form>
  );
}
