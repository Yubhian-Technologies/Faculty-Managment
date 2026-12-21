"use client";

import { ExternalLink, FileCheck2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

export function GrnDetailsCard({ request }: { request: IndentRequest }) {
  const g = request.grnDetails;
  if (!g && !request.grnNumber) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-emerald-600" />
          Goods Receipt Note (GRN #{g?.grnNo ?? request.grnNumber})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {g ? (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4 rounded-md border bg-muted/20 p-3">
              <div><span className="text-muted-foreground">GRNNo: </span><span className="font-medium">{g.grnNo}</span></div>
              <div><span className="text-muted-foreground">Date: </span><span className="font-medium">{g.date}</span></div>
              {g.lrNo && <div><span className="text-muted-foreground">LRNo: </span><span className="font-medium">{g.lrNo}</span></div>}
              {g.gpNo && <div><span className="text-muted-foreground">GPNo: </span><span className="font-medium">{g.gpNo}</span></div>}
              {g.gpDt && <div><span className="text-muted-foreground">GPDt: </span><span className="font-medium">{g.gpDt}</span></div>}
              {g.invoiceNo && <div><span className="text-muted-foreground">InvoiceNo: </span><span className="font-medium">{g.invoiceNo}</span></div>}
              {g.invoiceDt && <div><span className="text-muted-foreground">InvoiceDt: </span><span className="font-medium">{g.invoiceDt}</span></div>}
              {g.reqNoAndDt && <div><span className="text-muted-foreground">ReqNo&amp;Dt: </span><span className="font-medium">{g.reqNoAndDt}</span></div>}
              {g.poNoAndDt && <div><span className="text-muted-foreground">PONo&amp;Dt: </span><span className="font-medium">{g.poNoAndDt}</span></div>}
              {g.supplierAddress && (
                <div className="col-span-2 sm:col-span-3 lg:col-span-4">
                  <span className="text-muted-foreground">Supplier Address: </span>
                  <span className="font-medium">{g.supplierAddress}</span>
                </div>
              )}
            </div>

            {g.items.length > 0 && (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 border-b text-left">
                    <tr>
                      <th className="p-2">SNo.</th>
                      <th className="p-2">Item Code</th>
                      <th className="p-2">Item Name</th>
                      <th className="p-2">Specification</th>
                      <th className="p-2">UOM</th>
                      <th className="p-2 text-right">DCQty</th>
                      <th className="p-2 text-right">ReceivedQty</th>
                      <th className="p-2 text-right">Accepted Qty</th>
                      <th className="p-2 text-right">UnitPrice</th>
                      <th className="p-2 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {g.items.map((it) => (
                      <tr key={it.id}>
                        <td className="p-2">{it.sNo}</td>
                        <td className="p-2">{it.itemCode || "—"}</td>
                        <td className="p-2 font-medium">{it.itemName}</td>
                        <td className="p-2">{it.itemSpecification || "—"}</td>
                        <td className="p-2">{it.uom}</td>
                        <td className="p-2 text-right">{it.dcQty}</td>
                        <td className="p-2 text-right">{it.receivedQty}</td>
                        <td className="p-2 text-right font-medium">{it.acceptedQty}</td>
                        <td className="p-2 text-right">{formatCurrency(it.unitPrice)}</td>
                        <td className="p-2 text-right font-medium">{formatCurrency(it.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-muted-foreground font-medium">Narration</p>
                <p className="text-sm">{g.narration}</p>
              </div>
              <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                <div className="flex justify-between"><span className="text-muted-foreground">Gross</span><span>{formatCurrency(g.gross)}</span></div>
                {g.discount !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">Discount (-)</span><span>{formatCurrency(g.discount)}</span></div>}
                {g.sgst !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">SGST (+)</span><span>{formatCurrency(g.sgst)}</span></div>}
                {g.cgst !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">CGST (+)</span><span>{formatCurrency(g.cgst)}</span></div>}
                {g.igst !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">IGST (+)</span><span>{formatCurrency(g.igst)}</span></div>}
                {g.otherCharges !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">Other Charges (+)</span><span>{formatCurrency(g.otherCharges)}</span></div>}
                {g.freight !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">Freight (+)</span><span>{formatCurrency(g.freight)}</span></div>}
                {g.roundoff !== 0 && <div className="flex justify-between"><span className="text-muted-foreground">Roundoff</span><span>{formatCurrency(g.roundoff)}</span></div>}
                <div className="flex justify-between border-t pt-1.5 text-sm font-bold">
                  <span>Grand Total</span>
                  <span className="text-emerald-700">{formatCurrency(g.grandTotal)}</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          request.grnMessage && <p className="text-sm text-muted-foreground">{request.grnMessage}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
          <span>
            Prepared by {request.grnUploadedByName}
            {request.grnUploadedAt ? ` on ${formatDate(request.grnUploadedAt)}` : ""}
            {request.grnAcceptedByName ? ` · Accepted by ${request.grnAcceptedByName}` : ""}
          </span>
          {request.grnUrl && (
            <a
              href={request.grnUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary underline font-medium"
            >
              {request.grnFileName ?? "View Attached GRN"}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
