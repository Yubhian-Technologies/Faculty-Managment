"use client";

import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { NumberAndDateField } from "@/components/shared/indent/NumberAndDateField";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import {
  buildQuotationTermsSummary,
  computeQuotationTotals,
  formatQuotationTaxesText,
  type IndentItem,
  type IndentQuotation,
  type IndentQuotationItemPrice,
} from "@/types";

const MIN_QUOTATIONS = 3;

export function seedQuoteItemPrices(
  indentItems: IndentItem[] | undefined,
  existing?: IndentQuotationItemPrice[]
): IndentQuotationItemPrice[] {
  if (!indentItems || indentItems.length === 0) return existing ?? [];
  return indentItems.map((item, idx) => {
    const match =
      existing?.find((e) => e.itemId === item.id) ??
      existing?.[idx];
    const qty = Number(item.quantity) || 0;
    const unitRate = match ? Number(match.unitRate) || 0 : 0;
    return {
      itemId: item.id,
      description: item.description,
      quantity: qty,
      unitRate,
      total: Math.round(qty * unitRate * 100) / 100,
    };
  });
}

function emptyQuotation(indentItems?: IndentItem[]): IndentQuotation {
  const itemPrices = seedQuoteItemPrices(indentItems);
  return {
    id: crypto.randomUUID(),
    vendorName: "",
    vendorAddress: "",
    quotationNumber: "",
    termsAndConditions: "",
    basicPrice: 0,
    discount: 0,
    sgstPercent: 0,
    cgstPercent: 0,
    igstPercent: 0,
    freight: 0,
    otherCharges: 0,
    price: 0,
    expectedDeliveryDate: "",
    paymentTerms: "",
    warranty: "",
    taxes: "",
    transport: "",
    otherTerms: "",
    ...(itemPrices.length > 0 ? { itemPrices } : {}),
  };
}

interface QuotationsFormProps {
  quotations: IndentQuotation[];
  indentItems?: IndentItem[];
  selectedQuotationId?: string;
  onChange?: (quotations: IndentQuotation[]) => void;
  onSelectedChange?: (id: string) => void;
  readOnly?: boolean;
  allowSelectWhenReadOnly?: boolean;
}

export function QuotationsForm({
  quotations,
  indentItems,
  selectedQuotationId,
  onChange,
  onSelectedChange,
  readOnly = false,
  allowSelectWhenReadOnly = false,
}: QuotationsFormProps) {
  function updateQuotation(id: string, patch: Partial<IndentQuotation>) {
    onChange?.(
      quotations.map((q) => {
        if (q.id !== id) return q;
        const merged = { ...q, ...patch };
        if (
          "paymentTerms" in patch ||
          "warranty" in patch ||
          "taxes" in patch ||
          "transport" in patch ||
          "otherTerms" in patch
        ) {
          const prevSummary = buildQuotationTermsSummary({
            paymentTerms: q.paymentTerms,
            warranty: q.warranty,
            taxes: q.taxes,
            transport: q.transport,
            otherTerms: q.otherTerms,
          });
          if (!q.termsAndConditions?.trim() || q.termsAndConditions === prevSummary) {
            merged.termsAndConditions = buildQuotationTermsSummary({
              paymentTerms: merged.paymentTerms,
              warranty: merged.warranty,
              taxes: merged.taxes,
              transport: merged.transport,
              otherTerms: merged.otherTerms,
            });
          }
        }
        return merged;
      })
    );
  }

  function updateItemRate(q: IndentQuotation, itemIndex: number, unitRate: number) {
    const base = seedQuoteItemPrices(indentItems, q.itemPrices);
    const nextItems = base.map((it, idx) => {
      if (idx !== itemIndex) return it;
      const rate = Math.max(0, unitRate);
      return {
        ...it,
        unitRate: rate,
        total: Math.round(it.quantity * rate * 100) / 100,
      };
    });
    const nextBasic = Math.round(nextItems.reduce((sum, it) => sum + it.total, 0) * 100) / 100;
    const totals = computeQuotationTotals({ ...q, itemPrices: nextItems, basicPrice: nextBasic });
    updateQuotation(q.id, {
      itemPrices: nextItems,
      basicPrice: totals.basicPrice,
      price: totals.total,
      taxes: formatQuotationTaxesText(totals),
    });
  }

  function updatePricing(
    q: IndentQuotation,
    patch: Partial<
      Pick<
        IndentQuotation,
        "basicPrice" | "discount" | "sgstPercent" | "cgstPercent" | "igstPercent" | "freight" | "otherCharges"
      >
    >
  ) {
    const next = { ...q, ...patch };
    const totals = computeQuotationTotals(next);
    updateQuotation(q.id, {
      ...patch,
      taxes: formatQuotationTaxesText(totals),
      basicPrice: totals.basicPrice,
      price: totals.total,
    });
  }

  function addQuotation() {
    onChange?.([...quotations, emptyQuotation(indentItems)]);
  }

  function removeQuotation(id: string) {
    onChange?.(quotations.filter((q) => q.id !== id));
    if (id === selectedQuotationId) onSelectedChange?.("");
  }

  const list = readOnly ? quotations.filter((q) => q.vendorName || q.price) : quotations;

  return (
    <div className="space-y-3">
      {list.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No quotations added yet{!readOnly && ` - add at least ${MIN_QUOTATIONS}`}.
        </p>
      )}

      {list.map((q, i) => {
        const isSelected = q.id === selectedQuotationId;
        const rows = !readOnly && indentItems?.length ? seedQuoteItemPrices(indentItems, q.itemPrices) : q.itemPrices;
        const hasItemRows = !!rows && rows.length > 0;
        const hasRatedItems = !!rows?.some((it) => (Number(it.unitRate) || 0) > 0);
        const totals = computeQuotationTotals(q);

        return (
          <div
            key={q.id}
            className={cn(
              "rounded-lg border p-3 space-y-3",
              isSelected ? "border-green-400 bg-green-50/50" : "bg-muted/20"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Quotation {i + 1}
                </span>
                {q.addedBy === "FINANCE" && (
                  <Badge variant="outline" className="text-xs border-blue-300 bg-blue-50 text-blue-800">
                    Added by Finance
                  </Badge>
                )}
                {isSelected && (
                  <Badge className="bg-green-600 hover:bg-green-600 text-white text-xs gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    Selected
                  </Badge>
                )}
              </div>
              {(!readOnly || (allowSelectWhenReadOnly && onSelectedChange)) && (
                <div className="flex items-center gap-2">
                  {!isSelected && (
                    <Button type="button" variant="outline" size="sm" onClick={() => onSelectedChange?.(q.id)}>
                      {readOnly ? "Select This Quotation" : "Recommend"}
                    </Button>
                  )}
                  {!readOnly && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeQuotation(q.id)}
                      disabled={quotations.length <= MIN_QUOTATIONS}
                      aria-label="Remove quotation"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  )}
                </div>
              )}
            </div>

            {readOnly ? (
              <div className="space-y-3 text-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Vendor</p>
                    <p className="font-medium">{q.vendorName}</p>
                  </div>
                  {q.quotationNumber && (
                    <div>
                      <p className="text-xs text-muted-foreground">Quotation No. &amp; Date</p>
                      <p className="font-medium">{q.quotationNumber}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-muted-foreground">Total Quoted Amount</p>
                    <p className="font-semibold text-emerald-700">{formatCurrency(q.price)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Expected Delivery</p>
                    <p className="font-medium">
                      {q.expectedDeliveryDate ? formatDate(new Date(q.expectedDeliveryDate)) : "-"}
                    </p>
                  </div>
                  {q.vendorAddress && (
                    <div className="sm:col-span-4">
                      <p className="text-xs text-muted-foreground">Vendor Address</p>
                      <p className="font-medium">{q.vendorAddress}</p>
                    </div>
                  )}
                </div>

                {hasItemRows && (
                  <div className="overflow-x-auto rounded-md border bg-background">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 border-b text-left">
                        <tr>
                          <th className="p-2">Item</th>
                          <th className="p-2 text-right">Qty</th>
                          <th className="p-2 text-right">Quoted Unit Rate</th>
                          <th className="p-2 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows!.map((it, idx) => (
                          <tr key={it.itemId || idx}>
                            <td className="p-2 font-medium">{it.description}</td>
                            <td className="p-2 text-right">{it.quantity}</td>
                            <td className="p-2 text-right">{formatCurrency(it.unitRate)}</td>
                            <td className="p-2 text-right font-medium">{formatCurrency(it.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-md border bg-background p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-muted-foreground uppercase tracking-wide text-[11px]">
                      Terms, Warranty &amp; Conditions
                    </p>
                    {q.warranty && <p><span className="text-muted-foreground">Warranty:</span> {q.warranty}</p>}
                    {q.paymentTerms && <p><span className="text-muted-foreground">Payment Terms:</span> {q.paymentTerms}</p>}
                    <p>
                      <span className="text-muted-foreground">Taxes:</span>{" "}
                      {formatQuotationTaxesText(totals)}
                    </p>
                    {q.transport && <p><span className="text-muted-foreground">Transport:</span> {q.transport}</p>}
                    {q.otherTerms && <p><span className="text-muted-foreground">Other Terms:</span> {q.otherTerms}</p>}
                    {!q.warranty && !q.paymentTerms && !q.taxes && !q.transport && !q.otherTerms && q.termsAndConditions && (
                      <p className="pt-0.5 text-muted-foreground">{q.termsAndConditions}</p>
                    )}
                    {!q.warranty && !q.paymentTerms && !q.taxes && !q.transport && !q.otherTerms && !q.termsAndConditions && (
                      <p className="text-muted-foreground">—</p>
                    )}
                  </div>

                  <div className="rounded-md border bg-background p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-muted-foreground uppercase tracking-wide text-[11px]">
                      Amount &amp; Tax Summary
                    </p>
                    <div className="flex justify-between"><span className="text-muted-foreground">Basic Price</span><span>{formatCurrency(totals.basicPrice)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span>{totals.discount > 0 ? `-${formatCurrency(totals.discount)}` : formatCurrency(0)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">SGST ({totals.sgstPercent}%)</span><span>{formatCurrency(totals.sgstAmount)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">CGST ({totals.cgstPercent}%)</span><span>{formatCurrency(totals.cgstAmount)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">IGST ({totals.igstPercent}%)</span><span>{formatCurrency(totals.igstAmount)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Total Tax (GST)</span><span>{formatCurrency(totals.sgstAmount + totals.cgstAmount + totals.igstAmount)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Freight</span><span>{formatCurrency(totals.freight)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Other Charges</span><span>{formatCurrency(totals.otherCharges)}</span></div>
                    <div className="flex justify-between border-t pt-1 font-bold text-emerald-700">
                      <span>Total Quoted Amount</span>
                      <span>{formatCurrency(q.price)}</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Vendor Name <span className="text-destructive">*</span></Label>
                    <Input
                      value={q.vendorName}
                      onChange={(e) => updateQuotation(q.id, { vendorName: e.target.value })}
                      placeholder="Vendor / supplier name"
                    />
                  </div>
                  <NumberAndDateField
                    label="Quotation No. with Date"
                    value={q.quotationNumber ?? ""}
                    onChange={(v) => updateQuotation(q.id, { quotationNumber: v })}
                    placeholder="e.g. QUT-12"
                  />
                  <div className="space-y-1.5">
                    <Label className="text-xs">Expected Delivery Date <span className="text-destructive">*</span></Label>
                    <Input
                      type="date"
                      value={q.expectedDeliveryDate}
                      onChange={(e) => updateQuotation(q.id, { expectedDeliveryDate: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">
                      Total Quoted Amount (₹) <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="0"
                      value={q.price === 0 ? "" : q.price}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        const hasBreakdown =
                          hasRatedItems ||
                          (Number(q.discount) || 0) > 0 ||
                          (Number(q.sgstPercent) || 0) > 0 ||
                          (Number(q.cgstPercent) || 0) > 0 ||
                          (Number(q.igstPercent) || 0) > 0 ||
                          (Number(q.freight) || 0) > 0 ||
                          (Number(q.otherCharges) || 0) > 0;
                        updateQuotation(q.id, {
                          price: val,
                          ...(hasBreakdown ? {} : { basicPrice: val }),
                        });
                      }}
                      className="font-semibold"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Auto-calculates from items, discount &amp; GST below, or enter total
                    </p>
                  </div>
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                    <Label className="text-xs">Vendor Address</Label>
                    <Input
                      value={q.vendorAddress ?? ""}
                      onChange={(e) => updateQuotation(q.id, { vendorAddress: e.target.value })}
                      placeholder="Vendor / supplier full address"
                    />
                  </div>
                </div>

                {hasItemRows && (
                  <div className="overflow-x-auto rounded-md border bg-background">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 border-b text-left">
                        <tr>
                          <th className="p-2">Item</th>
                          <th className="p-2 w-16 text-right">Qty</th>
                          <th className="p-2 w-28 text-right">Est. Rate (Ref)</th>
                          <th className="p-2 w-36">Quoted Unit Rate (₹) *</th>
                          <th className="p-2 w-28 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows!.map((it, idx) => {
                          const estRef = indentItems?.[idx]?.estimatedUnitPrice;
                          return (
                            <tr key={it.itemId || idx}>
                              <td className="p-2 font-medium">{it.description}</td>
                              <td className="p-2 text-right">{it.quantity}</td>
                              <td className="p-2 text-right text-muted-foreground">
                                {estRef !== undefined ? formatCurrency(estRef) : "—"}
                              </td>
                              <td className="p-1.5">
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  placeholder="0"
                                  className="h-8 text-xs"
                                  value={it.unitRate === 0 ? "" : it.unitRate}
                                  onChange={(e) =>
                                    updateItemRate(q, idx, Number(e.target.value) || 0)
                                  }
                                />
                              </td>
                              <td className="p-2 text-right font-semibold">
                                {formatCurrency(it.total)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Tax, Discount, Freight & Net Total */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-md border bg-background p-3 space-y-2.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      Terms, Warranty &amp; Conditions <span className="text-destructive">*</span>
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Warranty</Label>
                        <Input
                          className="h-8 text-xs"
                          value={q.warranty ?? ""}
                          onChange={(e) => updateQuotation(q.id, { warranty: e.target.value })}
                          placeholder="e.g. 1 Year Onsite Warranty"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Payment Terms</Label>
                        <Input
                          className="h-8 text-xs"
                          value={q.paymentTerms ?? ""}
                          onChange={(e) => updateQuotation(q.id, { paymentTerms: e.target.value })}
                          placeholder="e.g. 100% after installation"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Taxes (Total Tax)</Label>
                        <div className="h-8 flex items-center rounded-md border bg-muted/40 px-2.5 text-xs font-medium">
                          {formatQuotationTaxesText(totals)}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Transport</Label>
                        <Input
                          className="h-8 text-xs"
                          value={q.transport ?? ""}
                          onChange={(e) => updateQuotation(q.id, { transport: e.target.value })}
                          placeholder="e.g. Door delivery free"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-[11px] text-muted-foreground">Other Terms &amp; Details</Label>
                        <Textarea
                          className="text-xs"
                          rows={2}
                          value={
                            q.otherTerms ??
                            (!q.warranty && !q.paymentTerms && !q.taxes && !q.transport
                              ? q.termsAndConditions
                              : "")
                          }
                          onChange={(e) =>
                            updateQuotation(q.id, {
                              otherTerms: e.target.value,
                            })
                          }
                          placeholder="Additional quotation terms & conditions..."
                        />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-md border bg-background p-3 space-y-2 text-xs h-fit">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b pb-1.5">
                      Pricing &amp; GST Breakdown
                    </p>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">Basic Price (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        readOnly={hasRatedItems}
                        value={totals.basicPrice === 0 ? "" : totals.basicPrice}
                        onChange={(e) =>
                          updatePricing(q, { basicPrice: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">Discount (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.discount ?? 0) === 0 ? "" : q.discount}
                        onChange={(e) =>
                          updatePricing(q, { discount: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">
                        SGST % {totals.sgstAmount > 0 ? `(${formatCurrency(totals.sgstAmount)})` : ""}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.sgstPercent ?? 0) === 0 ? "" : q.sgstPercent}
                        onChange={(e) =>
                          updatePricing(q, { sgstPercent: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">
                        CGST % {totals.cgstAmount > 0 ? `(${formatCurrency(totals.cgstAmount)})` : ""}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.cgstPercent ?? 0) === 0 ? "" : q.cgstPercent}
                        onChange={(e) =>
                          updatePricing(q, { cgstPercent: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">
                        IGST % {totals.igstAmount > 0 ? `(${formatCurrency(totals.igstAmount)})` : ""}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.igstPercent ?? 0) === 0 ? "" : q.igstPercent}
                        onChange={(e) =>
                          updatePricing(q, { igstPercent: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">Freight (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.freight ?? 0) === 0 ? "" : q.freight}
                        onChange={(e) =>
                          updatePricing(q, { freight: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">Other Charges (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="0"
                        value={(q.otherCharges ?? 0) === 0 ? "" : q.otherCharges}
                        onChange={(e) =>
                          updatePricing(q, { otherCharges: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 w-32 text-right text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label className="text-xs text-muted-foreground font-normal">Total Tax (GST)</Label>
                      <span className="w-32 text-right font-medium text-foreground">
                        {formatCurrency(totals.sgstAmount + totals.cgstAmount + totals.igstAmount)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t pt-2 text-sm font-bold">
                      <span>Total Amount (Net Worth)</span>
                      <span className="text-emerald-700">{formatCurrency(q.price || totals.total)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={addQuotation}>
          <Plus className="h-4 w-4 mr-1" />
          Add Quotation
        </Button>
      )}
    </div>
  );
}
