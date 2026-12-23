"use client";

import { FileText } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";
import { formatQuotationTaxesText, type IndentRequest } from "@/types";

export function PurchaseOrderDetailsCard({ request }: { request: IndentRequest }) {
  const po = request.purchaseOrder;
  if (!po) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <FileText className="h-4 w-4 text-sky-600" />
          Purchase Order {po.pqNoWithDate ? `(${po.pqNoWithDate})` : ""}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {(po.selectedQuotation || request.selectedQuotationId) && (() => {
          const sq =
            po.selectedQuotation ??
            (request.quotations ?? []).find((q) => q.id === request.selectedQuotationId);
          if (!sq) return null;
          return (
            <div className="rounded-md border border-emerald-300 bg-emerald-50/50 p-3 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-emerald-900">
                  Selected Quotation (Finance Approved)
                  {sq.addedBy === "FINANCE" ? " · Provided by Finance" : ""}
                </span>
                <span className="font-semibold text-emerald-900">{formatCurrency(sq.price)}</span>
              </div>
              <p className="text-emerald-900">
                <span className="font-medium">Vendor:</span> {sq.vendorName}
                {sq.expectedDeliveryDate ? ` · Delivery: ${sq.expectedDeliveryDate}` : ""}
              </p>
              {sq.termsAndConditions && (
                <p className="text-emerald-800">
                  <span className="font-medium">Terms:</span> {sq.termsAndConditions}
                </p>
              )}
            </div>
          );
        })()}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-md border bg-muted/20 p-3">
          <div>
            <span className="text-muted-foreground font-medium block">Address (Institution):</span>
            <p className="whitespace-pre-line font-medium mt-0.5">{po.address || "—"}</p>
          </div>
          <div>
            <span className="text-muted-foreground font-medium block">Supplier Address:</span>
            <p className="whitespace-pre-line font-medium mt-0.5">{po.supplierAddress || "—"}</p>
          </div>
          <div>
            <span className="text-muted-foreground font-medium block">Consignee Address:</span>
            <p className="whitespace-pre-line font-medium mt-0.5">{po.consigneeAddress || "—"}</p>
          </div>
          <div className="space-y-1">
            {po.reqNoWithDate && <div><span className="text-muted-foreground">Req No. with Date: </span><span className="font-medium">{po.reqNoWithDate}</span></div>}
            {po.enqWithDate && <div><span className="text-muted-foreground">Enq with Date: </span><span className="font-medium">{po.enqWithDate}</span></div>}
            {po.qutNoWithDate && <div><span className="text-muted-foreground">Qut No with Date: </span><span className="font-medium">{po.qutNoWithDate}</span></div>}
            {po.pqNoWithDate && <div><span className="text-muted-foreground">PQ No with Date: </span><span className="font-medium">{po.pqNoWithDate}</span></div>}
            {po.phNo && <div><span className="text-muted-foreground">Ph No.: </span><span className="font-medium">{po.phNo}</span></div>}
            {po.contactNo && <div><span className="text-muted-foreground">Contact No.: </span><span className="font-medium">{po.contactNo}</span></div>}
            {!po.phNo && !po.contactNo && po.phNoAndContactNo && (
              <div><span className="text-muted-foreground">Ph No. &amp; Contact No.: </span><span className="font-medium">{po.phNoAndContactNo}</span></div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 border-b text-left">
              <tr>
                <th className="p-2">S.No.</th>
                <th className="p-2">Description</th>
                <th className="p-2">Specification</th>
                <th className="p-2">UOM</th>
                <th className="p-2 text-right">Qty</th>
                <th className="p-2 text-right">Rate</th>
                <th className="p-2 text-right">Value</th>
                <th className="p-2 text-right">Dis%</th>
                <th className="p-2 text-right">SGST</th>
                <th className="p-2 text-right">CGST</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {po.items.map((it) => (
                <tr key={it.id}>
                  <td className="p-2">{it.sNo}</td>
                  <td className="p-2 font-medium">{it.description}</td>
                  <td className="p-2">{it.itemSpecification || "—"}</td>
                  <td className="p-2">{it.uom}</td>
                  <td className="p-2 text-right">{it.qty}</td>
                  <td className="p-2 text-right">{formatCurrency(it.rate)}</td>
                  <td className="p-2 text-right font-medium">{formatCurrency(it.value)}</td>
                  <td className="p-2 text-right">{it.discountPercent}%</td>
                  <td className="p-2 text-right">{formatCurrency(it.sgst)}</td>
                  <td className="p-2 text-right">{formatCurrency(it.cgst)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <div>
              <span className="text-muted-foreground font-medium block">Rupees in Words</span>
              <p className="font-medium text-sm mt-0.5">{po.rupeesInWords}</p>
            </div>
            <div className="rounded-md border bg-muted/10 p-3 space-y-1">
              <p className="font-semibold mb-1">Terms and Conditions</p>
              <p><span className="text-muted-foreground">1) Usage at: </span>{po.termsAndConditions.usageAt || "—"}</p>
              <p><span className="text-muted-foreground">2) Payment terms: </span>{po.termsAndConditions.paymentTerms || "—"}</p>
              <p><span className="text-muted-foreground">3) Delivery period: </span>{po.termsAndConditions.deliveryPeriod || "—"}</p>
              <p><span className="text-muted-foreground">4) Warranty: </span>{po.termsAndConditions.warranty || "—"}</p>
              <p><span className="text-muted-foreground">5) Taxes: </span>{formatQuotationTaxesText(po)}</p>
              <p><span className="text-muted-foreground">6) Transport: </span>{po.termsAndConditions.transport || "—"}</p>
              <p><span className="text-muted-foreground">7) Other terms: </span>{po.termsAndConditions.otherTerms || "—"}</p>
            </div>
          </div>

          <div className="rounded-md border bg-muted/20 p-3 space-y-1 h-fit">
            <div className="flex justify-between"><span className="text-muted-foreground">Basic Price</span><span>{formatCurrency(po.basicPrice)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span>{formatCurrency(po.discount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">SGST ({po.sgstPercent}%)</span><span>{formatCurrency(po.sgstAmount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">CGST ({po.cgstPercent}%)</span><span>{formatCurrency(po.cgstAmount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">IGST ({po.igstPercent}%)</span><span>{formatCurrency(po.igstAmount)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Freight</span><span>{formatCurrency(po.freight)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Other Charges</span><span>{formatCurrency(po.otherCharges)}</span></div>
            <div className="flex justify-between border-t pt-1.5 text-sm font-bold">
              <span>Net Worth</span>
              <span className="text-sky-700">{formatCurrency(po.netWorth)}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
