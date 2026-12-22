"use client";

import { ExternalLink, FileCheck2, Printer } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { numberToIndianRupeesWords } from "@/lib/budget/rupeesInWords";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

function escapeHtml(value: string | number | undefined | null): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function printGrnDocument(request: IndentRequest) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    toast({
      variant: "destructive",
      title: "Popup blocked",
      description: "Allow popups for this site to print the GRN.",
    });
    return;
  }

  const g = request.grnDetails;
  const grnNo = g?.grnNo ?? request.grnNumber ?? "";
  const preparedAt = request.grnUploadedAt ? formatDate(request.grnUploadedAt) : "";
  const acceptedAt = request.grnAcceptedAt ? formatDate(request.grnAcceptedAt) : "";

  const metaRows: Array<[string, string]> = g
    ? [
        ["GRN No.", g.grnNo],
        ["Date", g.date],
        ...(g.lrNo ? [["LR No.", g.lrNo] as [string, string]] : []),
        ...(g.gpNo ? [["GP No.", g.gpNo] as [string, string]] : []),
        ...(g.gpDt ? [["GP Date", g.gpDt] as [string, string]] : []),
        ...(g.invoiceNo ? [["Invoice No.", g.invoiceNo] as [string, string]] : []),
        ...(g.invoiceDt ? [["Invoice Date", g.invoiceDt] as [string, string]] : []),
        ...(g.reqNoAndDt ? [["Req No. & Date", g.reqNoAndDt] as [string, string]] : []),
        ...(g.poNoAndDt ? [["PO No. & Date", g.poNoAndDt] as [string, string]] : []),
      ]
    : [["GRN No.", grnNo]];

  const itemRowsHtml = (g?.items ?? [])
    .map(
      (it) => `
      <tr>
        <td style="text-align:center;">${escapeHtml(it.sNo)}</td>
        <td>${escapeHtml(it.itemCode || "—")}</td>
        <td><strong>${escapeHtml(it.itemName)}</strong></td>
        <td>${escapeHtml(it.itemSpecification || "—")}</td>
        <td>${escapeHtml(it.uom)}</td>
        <td style="text-align:right;">${escapeHtml(it.dcQty)}</td>
        <td style="text-align:right;">${escapeHtml(it.receivedQty)}</td>
        <td style="text-align:right;"><strong>${escapeHtml(it.acceptedQty)}</strong></td>
        <td style="text-align:right;">${escapeHtml(formatCurrency(it.unitPrice))}</td>
        <td style="text-align:right;"><strong>${escapeHtml(formatCurrency(it.value))}</strong></td>
      </tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>GRN - ${escapeHtml(grnNo)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; font-size: 11px; margin: 0; padding: 0; }
    .header { border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
    .title { font-size: 18px; font-weight: 700; letter-spacing: 0.4px; margin: 0; }
    .subtitle { font-size: 11px; color: #4b5563; margin-top: 3px; }
    .meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 12px; border: 1px solid #d1d5db; border-radius: 4px; padding: 8px 10px; margin-bottom: 12px; background: #f9fafb; }
    .meta-item span { color: #6b7280; }
    .meta-item strong { color: #111827; }
    .full-span { grid-column: 1 / -1; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border: 1px solid #d1d5db; padding: 5px 6px; font-size: 10.5px; }
    th { background: #f3f4f6; font-weight: 700; text-align: left; }
    .bottom-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 14px; margin-bottom: 24px; }
    .box { border: 1px solid #d1d5db; border-radius: 4px; padding: 8px 10px; }
    .box-title { font-weight: 700; color: #374151; margin-bottom: 4px; font-size: 11px; }
    .summary-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .summary-total { border-top: 1.5px solid #111827; margin-top: 4px; padding-top: 5px; font-weight: 700; font-size: 12px; }
    .signatures { display: grid; grid-template-columns: repeat(2, 1fr); gap: 36px; margin-top: 36px; }
    .sig-block { border-top: 1px solid #374151; padding-top: 5px; font-size: 10.5px; }
    .sig-meta { color: #4b5563; font-size: 10px; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">GOODS RECEIPT NOTE (GRN)</h1>
      <div class="subtitle">${escapeHtml(request.department)} &middot; Indent: ${escapeHtml(request.title)}</div>
    </div>
    <div style="text-align:right;">
      <div><strong>GRN #:</strong> ${escapeHtml(grnNo)}</div>
      <div style="color:#4b5563;">Printed: ${escapeHtml(formatDate(new Date()))}</div>
    </div>
  </div>

  <div class="meta-grid">
    ${metaRows
      .map(
        ([label, val]) =>
          `<div class="meta-item"><span>${escapeHtml(label)}: </span><strong>${escapeHtml(val)}</strong></div>`
      )
      .join("")}
    ${
      g?.supplierAddress
        ? `<div class="meta-item full-span"><span>Supplier Address: </span><strong>${escapeHtml(g.supplierAddress)}</strong></div>`
        : ""
    }
  </div>

  ${
    g && g.items.length > 0
      ? `<table>
          <thead>
            <tr>
              <th style="text-align:center;">SNo.</th>
              <th>Item Code</th>
              <th>Item Name</th>
              <th>Specification</th>
              <th>UOM</th>
              <th style="text-align:right;">DCQty</th>
              <th style="text-align:right;">ReceivedQty</th>
              <th style="text-align:right;">Accepted Qty</th>
              <th style="text-align:right;">UnitPrice</th>
              <th style="text-align:right;">Value</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>`
      : ""
  }

  <div class="bottom-grid">
    <div class="box">
      <div class="box-title">Narration / Remarks</div>
      <div>${escapeHtml(g?.narration ?? request.grnMessage ?? "—")}</div>
      ${
        g
          ? `<div style="margin-top:8px;"><strong>Amount in Words:</strong> ${escapeHtml(
              numberToIndianRupeesWords(g.grandTotal)
            )}</div>`
          : ""
      }
    </div>
    ${
      g
        ? `<div class="box">
            <div class="summary-row"><span>Gross</span><span>${escapeHtml(formatCurrency(g.gross))}</span></div>
            ${g.discount !== 0 ? `<div class="summary-row"><span>Discount (-)</span><span>${escapeHtml(formatCurrency(g.discount))}</span></div>` : ""}
            ${g.sgst !== 0 ? `<div class="summary-row"><span>SGST (+)</span><span>${escapeHtml(formatCurrency(g.sgst))}</span></div>` : ""}
            ${g.cgst !== 0 ? `<div class="summary-row"><span>CGST (+)</span><span>${escapeHtml(formatCurrency(g.cgst))}</span></div>` : ""}
            ${g.igst !== 0 ? `<div class="summary-row"><span>IGST (+)</span><span>${escapeHtml(formatCurrency(g.igst))}</span></div>` : ""}
            ${g.otherCharges !== 0 ? `<div class="summary-row"><span>Other Charges (+)</span><span>${escapeHtml(formatCurrency(g.otherCharges))}</span></div>` : ""}
            ${g.freight !== 0 ? `<div class="summary-row"><span>Freight (+)</span><span>${escapeHtml(formatCurrency(g.freight))}</span></div>` : ""}
            ${g.roundoff !== 0 ? `<div class="summary-row"><span>Roundoff</span><span>${escapeHtml(formatCurrency(g.roundoff))}</span></div>` : ""}
            <div class="summary-row summary-total"><span>Grand Total</span><span>${escapeHtml(formatCurrency(g.grandTotal))}</span></div>
          </div>`
        : "<div></div>"
    }
  </div>

  <div class="signatures">
    <div class="sig-block">
      <div><strong>Prepared By (HOD)</strong></div>
      <div class="sig-meta">${escapeHtml(request.grnUploadedByName ?? request.hodName)}${preparedAt ? ` &middot; ${escapeHtml(preparedAt)}` : ""}</div>
    </div>
    <div class="sig-block">
      <div><strong>Accepted By (Principal / VP)</strong></div>
      <div class="sig-meta">${escapeHtml(request.grnAcceptedByName ?? "—")}${acceptedAt ? ` &middot; ${escapeHtml(acceptedAt)}` : ""}</div>
    </div>
  </div>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => {
    printWindow.print();
  }, 300);
}

export function GrnDetailsCard({
  request,
  canPrint = false,
}: {
  request: IndentRequest;
  canPrint?: boolean;
}) {
  const g = request.grnDetails;
  if (!g && !request.grnNumber) return null;

  return (
    <Card>
      <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-emerald-600" />
          Goods Receipt Note (GRN #{g?.grnNo ?? request.grnNumber})
        </CardTitle>
        {canPrint && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => printGrnDocument(request)}
          >
            <Printer className="h-3.5 w-3.5 mr-1.5" />
            Print GRN
          </Button>
        )}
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
