"use client";

import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { NumberAndDateField } from "@/components/shared/indent/NumberAndDateField";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import type { IndentItem, IndentQuotation, IndentQuotationItemPrice } from "@/types";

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
    price: 0,
    expectedDeliveryDate: "",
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
    onChange?.(quotations.map((q) => (q.id === id ? { ...q, ...patch } : q)));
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
    const nextTotal = Math.round(nextItems.reduce((sum, it) => sum + it.total, 0) * 100) / 100;
    updateQuotation(q.id, { itemPrices: nextItems, price: nextTotal });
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
                    <p className="text-xs text-muted-foreground">Total Quoted Price</p>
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

                <div>
                  <p className="text-xs text-muted-foreground">Terms and Conditions</p>
                  <p className="mt-1 rounded bg-background p-2">{q.termsAndConditions || "-"}</p>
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
                      Total Quoted Price (₹) <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={q.price}
                      readOnly={hasItemRows}
                      onChange={(e) =>
                        updateQuotation(q.id, { price: Math.max(0, Number(e.target.value)) })
                      }
                      className={hasItemRows ? "bg-muted font-semibold" : undefined}
                    />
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
                                  className="h-8 text-xs"
                                  value={it.unitRate}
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

                <div className="space-y-1.5">
                  <Label className="text-xs">Terms &amp; Conditions <span className="text-destructive">*</span></Label>
                  <Textarea
                    value={q.termsAndConditions}
                    onChange={(e) => updateQuotation(q.id, { termsAndConditions: e.target.value })}
                    rows={2}
                    placeholder="Payment terms, warranty, taxes, freight..."
                  />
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
