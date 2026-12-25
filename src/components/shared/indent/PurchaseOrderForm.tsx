"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NumberAndDateField } from "@/components/shared/indent/NumberAndDateField";
import { numberToIndianRupeesWords } from "@/lib/budget/rupeesInWords";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  formatQuotationTaxesText,
  type IndentPurchaseOrder,
  type IndentPurchaseOrderItem,
  type IndentRequest,
} from "@/types";

export function createInitialPurchaseOrder(request: IndentRequest): IndentPurchaseOrder {
  if (request.purchaseOrder) return request.purchaseOrder;
  const selectedQuote = (request.quotations ?? []).find((q) => q.id === request.selectedQuotationId);
  const estTotal = (request.items ?? []).reduce(
    (sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.estimatedUnitPrice) || 0),
    0
  );
  const hasItemizedQuote = !!selectedQuote?.itemPrices?.length;
  const quoteBasicTarget = selectedQuote
    ? (selectedQuote.basicPrice && selectedQuote.basicPrice > 0 ? selectedQuote.basicPrice : selectedQuote.price)
    : 0;

  const items: IndentPurchaseOrderItem[] = (request.items ?? []).map((it, idx) => {
    const qty = Number(it.quantity) || 0;
    let rate = Number(it.estimatedUnitPrice) || 0;
    if (hasItemizedQuote) {
      const qIt =
        selectedQuote!.itemPrices!.find((p) => p.itemId === it.id) ??
        selectedQuote!.itemPrices![idx];
      if (qIt) rate = Number(qIt.unitRate) || 0;
    } else if (selectedQuote && quoteBasicTarget > 0) {
      if ((request.items ?? []).length === 1 && qty > 0) {
        rate = Math.round((quoteBasicTarget / qty) * 100) / 100;
      } else if (estTotal > 0) {
        rate = Math.round(((rate * quoteBasicTarget) / estTotal) * 100) / 100;
      }
    }
    return {
      id: crypto.randomUUID(),
      sNo: idx + 1,
      description: it.description,
      itemSpecification: "",
      uom: "Nos",
      qty,
      rate,
      value: Math.round(qty * rate * 100) / 100,
      discountPercent: 0,
      sgst: 0,
      cgst: 0,
    };
  });

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const finalItems =
    items.length > 0
      ? items
      : [
          {
            id: crypto.randomUUID(),
            sNo: 1,
            description: "",
            itemSpecification: "",
            uom: "Nos",
            qty: 1,
            rate: 0,
            value: 0,
            discountPercent: 0,
            sgst: 0,
            cgst: 0,
          },
        ];
  const basicPrice = round2(finalItems.reduce((sum, it) => sum + it.value, 0));
  const discount = round2(Number(selectedQuote?.discount) || 0);
  const sgstPercent = round2(Number(selectedQuote?.sgstPercent) || 0);
  const cgstPercent = round2(Number(selectedQuote?.cgstPercent) || 0);
  const igstPercent = round2(Number(selectedQuote?.igstPercent) || 0);
  const freight = round2(Number(selectedQuote?.freight) || 0);
  const otherCharges = round2(Number(selectedQuote?.otherCharges) || 0);
  const taxable = Math.max(0, round2(basicPrice - discount));
  const sgstAmount = round2((taxable * sgstPercent) / 100);
  const cgstAmount = round2((taxable * cgstPercent) / 100);
  const igstAmount = round2((taxable * igstPercent) / 100);
  const netWorth = round2(taxable + sgstAmount + cgstAmount + igstAmount + freight + otherCharges);

  const syncedTaxes = formatQuotationTaxesText({
    sgstPercent,
    cgstPercent,
    igstPercent,
    sgstAmount,
    cgstAmount,
    igstAmount,
  });

  return {
    address: "",
    supplierAddress: selectedQuote?.vendorAddress || selectedQuote?.vendorName || "",
    reqNoWithDate: `${request.id.slice(0, 8).toUpperCase()} / ${formatDate(request.createdAt)}`,
    enqWithDate: "",
    qutNoWithDate: selectedQuote?.quotationNumber ?? "",
    pqNoWithDate: "",
    consigneeAddress: "",
    phNo: "",
    contactNo: "",
    phNoAndContactNo: "",
    items: finalItems,
    rupeesInWords: numberToIndianRupeesWords(netWorth),
    basicPrice,
    discount,
    sgstPercent,
    cgstPercent,
    igstPercent,
    sgstAmount,
    cgstAmount,
    igstAmount,
    freight,
    otherCharges,
    netWorth,
    ...(selectedQuote ? { selectedQuotation: selectedQuote } : {}),
    termsAndConditions: {
      usageAt: "",
      paymentTerms: selectedQuote?.paymentTerms || selectedQuote?.termsAndConditions || "",
      deliveryPeriod: selectedQuote?.expectedDeliveryDate ?? "",
      warranty: selectedQuote?.warranty ?? "",
      taxes: syncedTaxes,
      transport: selectedQuote?.transport ?? "",
      otherTerms:
        selectedQuote?.otherTerms ||
        (selectedQuote?.paymentTerms ? selectedQuote?.termsAndConditions ?? "" : ""),
    },
  };
}

function recomputePo(next: IndentPurchaseOrder, customDiscount?: number): IndentPurchaseOrder {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const items = next.items.map((it, idx) => ({
    ...it,
    sNo: idx + 1,
    value: round2((Number(it.qty) || 0) * (Number(it.rate) || 0)),
  }));
  const basicPrice = round2(items.reduce((sum, it) => sum + it.value, 0));
  const itemDiscount = round2(
    items.reduce((sum, it) => sum + (it.value * (Number(it.discountPercent) || 0)) / 100, 0)
  );
  const discount = customDiscount !== undefined ? round2(customDiscount) : itemDiscount;
  const taxable = Math.max(0, round2(basicPrice - discount));
  const itemSgst = round2(items.reduce((sum, it) => sum + (Number(it.sgst) || 0), 0));
  const itemCgst = round2(items.reduce((sum, it) => sum + (Number(it.cgst) || 0), 0));
  const sgstAmount = next.sgstPercent > 0 ? round2((taxable * next.sgstPercent) / 100) : itemSgst;
  const cgstAmount = next.cgstPercent > 0 ? round2((taxable * next.cgstPercent) / 100) : itemCgst;
  const igstAmount = next.igstPercent > 0 ? round2((taxable * next.igstPercent) / 100) : 0;
  const netWorth = round2(
    taxable +
      sgstAmount +
      cgstAmount +
      igstAmount +
      (Number(next.freight) || 0) +
      (Number(next.otherCharges) || 0)
  );

  return {
    ...next,
    items,
    basicPrice,
    discount,
    sgstAmount,
    cgstAmount,
    igstAmount,
    netWorth,
    rupeesInWords: numberToIndianRupeesWords(netWorth),
    termsAndConditions: {
      ...next.termsAndConditions,
      taxes: formatQuotationTaxesText({
        sgstPercent: next.sgstPercent,
        cgstPercent: next.cgstPercent,
        igstPercent: next.igstPercent,
        sgstAmount,
        cgstAmount,
        igstAmount,
      }),
    },
  };
}

interface PurchaseOrderFormProps {
  value: IndentPurchaseOrder;
  onChange: (po: IndentPurchaseOrder) => void;
  disabled?: boolean;
}

export function PurchaseOrderForm({ value, onChange, disabled }: PurchaseOrderFormProps) {
  function setField<K extends keyof IndentPurchaseOrder>(key: K, fieldVal: IndentPurchaseOrder[K]) {
    onChange(recomputePo({ ...value, [key]: fieldVal }, key === "discount" ? Number(fieldVal) || 0 : value.discount));
  }

  function setTerm(key: keyof IndentPurchaseOrder["termsAndConditions"], fieldVal: string) {
    onChange({
      ...value,
      termsAndConditions: {
        ...value.termsAndConditions,
        [key]: fieldVal,
      },
    });
  }

  function updateItem(id: string, patch: Partial<IndentPurchaseOrderItem>) {
    const items = value.items.map((it) => (it.id === id ? { ...it, ...patch } : it));
    // Recompute discount from item discount% if qty/rate/discountPercent changed
    const recalcDiscount =
      "qty" in patch || "rate" in patch || "discountPercent" in patch ? undefined : value.discount;
    onChange(recomputePo({ ...value, items }, recalcDiscount));
  }

  return (
    <div className="space-y-5">
      {value.selectedQuotation && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50/60 p-3 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-900">
              Selected Quotation (Finance Approved)
              {value.selectedQuotation.addedBy === "FINANCE" ? " · Provided by Finance" : ""}
            </span>
            <span className="font-semibold text-emerald-900">
              {formatCurrency(value.selectedQuotation.price)}
            </span>
          </div>
          <p className="text-emerald-900">
            <span className="font-medium">Vendor:</span> {value.selectedQuotation.vendorName}
            {value.selectedQuotation.expectedDeliveryDate
              ? ` · Delivery: ${value.selectedQuotation.expectedDeliveryDate}`
              : ""}
          </p>
          {value.selectedQuotation.termsAndConditions && (
            <p className="text-emerald-800">
              <span className="font-medium">Terms:</span> {value.selectedQuotation.termsAndConditions}
            </p>
          )}
        </div>
      )}

      {/* Header & Party Addresses */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1 sm:col-span-2">
          <Label className="text-xs">Address (Buyer / Institution) <span className="text-destructive">*</span></Label>
          <Textarea
            value={value.address}
            onChange={(e) => onChange({ ...value, address: e.target.value })}
            placeholder="College / Institution full billing address"
            rows={2}
            disabled={disabled}
            className="text-xs"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label className="text-xs">Supplier Address <span className="text-destructive">*</span></Label>
          <Textarea
            value={value.supplierAddress}
            onChange={(e) => onChange({ ...value, supplierAddress: e.target.value })}
            placeholder="Supplier name and full address"
            rows={2}
            disabled={disabled}
            className="text-xs"
          />
        </div>

        <NumberAndDateField
          label="Req No. with Date"
          required
          value={value.reqNoWithDate}
          onChange={(v) => onChange({ ...value, reqNoWithDate: v })}
          placeholder="e.g. REQ-01"
          disabled={disabled}
        />
        <NumberAndDateField
          label="Enq with Date"
          value={value.enqWithDate}
          onChange={(v) => onChange({ ...value, enqWithDate: v })}
          placeholder="e.g. ENQ-05"
          disabled={disabled}
        />
        <NumberAndDateField
          label="Qut No with Date"
          value={value.qutNoWithDate}
          onChange={(v) => onChange({ ...value, qutNoWithDate: v })}
          placeholder="e.g. QUT-12"
          disabled={disabled}
        />
        <NumberAndDateField
          label="PQ No with Date"
          required
          value={value.pqNoWithDate}
          onChange={(v) => onChange({ ...value, pqNoWithDate: v })}
          placeholder="e.g. PO-2026-041"
          disabled={disabled}
        />

        <div className="space-y-1 sm:col-span-2">
          <Label className="text-xs">Consignee Address</Label>
          <Textarea
            value={value.consigneeAddress}
            onChange={(e) => onChange({ ...value, consigneeAddress: e.target.value })}
            placeholder="Delivery / Consignee address"
            rows={2}
            disabled={disabled}
            className="text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">
            Ph No. <span className="text-muted-foreground font-normal">(or Contact No. *)</span>
          </Label>
          <Input
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={12}
            value={value.phNo ?? ""}
            onChange={(e) => {
              const phNo = e.target.value.replace(/\D/g, "").slice(0, 12);
              const combined = [phNo, value.contactNo ?? ""].filter(Boolean).join(" / ");
              onChange({ ...value, phNo, phNoAndContactNo: combined });
            }}
            placeholder="10-12 digits only"
            disabled={disabled}
          />
          {value.phNo && !/^\d{10,12}$/.test(value.phNo) && (
            <p className="text-[11px] text-destructive">Enter 10–12 digits</p>
          )}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">
            Contact No. <span className="text-muted-foreground font-normal">(or Ph No. *)</span>
          </Label>
          <Input
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={10}
            value={value.contactNo ?? ""}
            onChange={(e) => {
              const contactNo = e.target.value.replace(/\D/g, "").slice(0, 10);
              const combined = [value.phNo ?? "", contactNo].filter(Boolean).join(" / ");
              onChange({ ...value, contactNo, phNoAndContactNo: combined });
            }}
            placeholder="10 digits mobile no."
            disabled={disabled}
          />
          {value.contactNo && !/^\d{10}$/.test(value.contactNo) && (
            <p className="text-[11px] text-destructive">Enter a 10-digit mobile number</p>
          )}
        </div>
      </div>

      {/* PO Items Table */}
      <div className="space-y-2">
        <Label className="text-sm font-semibold block">Purchase Order Line Items</Label>

        <div className="overflow-x-auto rounded-md border bg-background">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 border-b text-left">
              <tr>
                <th className="p-2 w-12">S.No.</th>
                <th className="p-2 min-w-[150px]">Description *</th>
                <th className="p-2 min-w-[150px]">Item Specification</th>
                <th className="p-2 w-20">UOM</th>
                <th className="p-2 w-20">Qty</th>
                <th className="p-2 w-24">Rate</th>
                <th className="p-2 w-24 text-right">Value</th>
                <th className="p-2 w-20">Dis%</th>
                <th className="p-2 w-22">SGST</th>
                <th className="p-2 w-22">CGST</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {value.items.map((row, idx) => (
                <tr key={row.id}>
                  <td className="p-1.5 text-center font-medium text-muted-foreground">{idx + 1}</td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.description}
                      onChange={(e) => updateItem(row.id, { description: e.target.value })}
                      placeholder="Item description"
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.itemSpecification}
                      onChange={(e) => updateItem(row.id, { itemSpecification: e.target.value })}
                      placeholder="Model / Specs"
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      className="h-8 text-xs"
                      value={row.uom}
                      onChange={(e) => updateItem(row.id, { uom: e.target.value })}
                      placeholder="Nos"
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs"
                      value={row.qty}
                      onChange={(e) => updateItem(row.id, { qty: Number(e.target.value) || 0 })}
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 text-xs"
                      value={row.rate}
                      onChange={(e) => updateItem(row.id, { rate: Number(e.target.value) || 0 })}
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5 text-right font-medium whitespace-nowrap">
                    {formatCurrency(row.value)}
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      className="h-8 text-xs"
                      value={row.discountPercent}
                      onChange={(e) => updateItem(row.id, { discountPercent: Number(e.target.value) || 0 })}
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 text-xs"
                      value={row.sgst}
                      onChange={(e) => updateItem(row.id, { sgst: Number(e.target.value) || 0 })}
                      disabled={disabled}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 text-xs"
                      value={row.cgst}
                      onChange={(e) => updateItem(row.id, { cgst: Number(e.target.value) || 0 })}
                      disabled={disabled}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Rupees in words + Pricing Summary */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-1">
            <Label className="text-xs">Rupees in Words</Label>
            <Input
              value={value.rupeesInWords}
              onChange={(e) => onChange({ ...value, rupeesInWords: e.target.value })}
              placeholder="Auto-generated from Net Worth"
              disabled={disabled}
            />
          </div>

          {/* Terms and Conditions */}
          <div className="rounded-md border bg-muted/10 p-3 space-y-2.5">
            <Label className="text-xs font-semibold block">Terms and Conditions</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">1) Usage at</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.usageAt}
                  onChange={(e) => setTerm("usageAt", e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">2) Payment terms</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.paymentTerms}
                  onChange={(e) => setTerm("paymentTerms", e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">3) Delivery period</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.deliveryPeriod}
                  onChange={(e) => setTerm("deliveryPeriod", e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">4) Warranty</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.warranty}
                  onChange={(e) => setTerm("warranty", e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">5) Taxes (Total Tax)</Label>
                <div className="h-8 flex items-center rounded-md border bg-muted/40 px-2.5 text-xs font-medium">
                  {formatQuotationTaxesText({
                    sgstPercent: value.sgstPercent,
                    cgstPercent: value.cgstPercent,
                    igstPercent: value.igstPercent,
                    sgstAmount: value.sgstAmount,
                    cgstAmount: value.cgstAmount,
                    igstAmount: value.igstAmount,
                  })}
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">6) Transport</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.transport}
                  onChange={(e) => setTerm("transport", e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-[11px] text-muted-foreground">7) Other terms</Label>
                <Input
                  className="h-8 text-xs"
                  value={value.termsAndConditions.otherTerms}
                  onChange={(e) => setTerm("otherTerms", e.target.value)}
                  disabled={disabled}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Money Breakdown */}
        <div className="rounded-md border bg-muted/20 p-4 space-y-2.5 text-sm h-fit">
          <div className="flex items-center justify-between border-b pb-2">
            <span className="text-muted-foreground">Basic Price</span>
            <span className="font-semibold">{formatCurrency(value.basicPrice)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">Discount (₹)</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.discount === 0 ? "" : value.discount}
              onChange={(e) => setField("discount", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">
              SGST % {value.sgstAmount > 0 ? `(${formatCurrency(value.sgstAmount)})` : ""}
            </Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.sgstPercent === 0 ? "" : value.sgstPercent}
              onChange={(e) => setField("sgstPercent", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">
              CGST % {value.cgstAmount > 0 ? `(${formatCurrency(value.cgstAmount)})` : ""}
            </Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.cgstPercent === 0 ? "" : value.cgstPercent}
              onChange={(e) => setField("cgstPercent", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">
              IGST % {value.igstAmount > 0 ? `(${formatCurrency(value.igstAmount)})` : ""}
            </Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.igstPercent === 0 ? "" : value.igstPercent}
              onChange={(e) => setField("igstPercent", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">Freight (₹)</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.freight === 0 ? "" : value.freight}
              onChange={(e) => setField("freight", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label className="text-xs text-muted-foreground font-normal">Other Charges (₹)</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={value.otherCharges === 0 ? "" : value.otherCharges}
              onChange={(e) => setField("otherCharges", Number(e.target.value) || 0)}
              disabled={disabled}
              className="h-8 w-36 text-right text-xs bg-background"
            />
          </div>
          <div className="flex items-center justify-between border-t pt-2.5 text-base font-bold">
            <span>Net Worth</span>
            <span className="text-sky-700">{formatCurrency(value.netWorth)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
