"use client";

import { ExternalLink, Receipt, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

export function GatePassDetailsCard({ request }: { request: IndentRequest }) {
  const hasGatePass = !!request.gatePassNumber;
  const hasReceipt = !!request.receiptUrl;
  if (!hasGatePass && !hasReceipt) return null;

  return (
    <div className="space-y-4">
      {hasGatePass && (
        <Card>
          <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="h-4 w-4 text-sky-600" />
              Gate Pass &amp; Delivery Status (Sl. No. {request.gatePassNumber})
            </CardTitle>
            <IndentStatusBadge status={request.status} />
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 rounded-md border bg-muted/20 p-3 text-xs">
              <div>
                <span className="text-muted-foreground">Sl. No.: </span>
                <span className="font-medium">{request.gatePassNumber}</span>
              </div>
              {request.gatePassDispatchDate && (
                <div>
                  <span className="text-muted-foreground">Date: </span>
                  <span className="font-medium">{request.gatePassDispatchDate}</span>
                </div>
              )}
              {request.gatePassSupplierName && (
                <div>
                  <span className="text-muted-foreground">Supplier: </span>
                  <span className="font-medium">{request.gatePassSupplierName}</span>
                </div>
              )}
              {request.gatePassMaterialName && (
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground">Material: </span>
                  <span className="font-medium">{request.gatePassMaterialName}</span>
                </div>
              )}
              {request.gatePassQuantity && (
                <div>
                  <span className="text-muted-foreground">Quantity: </span>
                  <span className="font-medium">{request.gatePassQuantity}</span>
                </div>
              )}
              {request.gatePassVehicleNumber && (
                <div>
                  <span className="text-muted-foreground">Vehicle No.: </span>
                  <span className="font-medium">{request.gatePassVehicleNumber}</span>
                </div>
              )}
              {request.gatePassUnloadingPoint && (
                <div>
                  <span className="text-muted-foreground">Unloading Point: </span>
                  <span className="font-medium">{request.gatePassUnloadingPoint}</span>
                </div>
              )}
              {request.gatePassInTime && (
                <div>
                  <span className="text-muted-foreground">In Time: </span>
                  <span className="font-medium">{request.gatePassInTime}</span>
                </div>
              )}
              {request.gatePassOutTime && (
                <div>
                  <span className="text-muted-foreground">Out Time: </span>
                  <span className="font-medium">{request.gatePassOutTime}</span>
                </div>
              )}
              {request.gatePassRemarks && (
                <div className="col-span-2 sm:col-span-3">
                  <span className="text-muted-foreground">Other Info: </span>
                  <span className="font-medium">{request.gatePassRemarks}</span>
                </div>
              )}
            </div>

            {request.gatePassUrl && (
              <div>
                <a
                  href={request.gatePassUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary underline font-medium text-xs"
                >
                  {request.gatePassFileName ?? "View Gate Pass Scan"}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <Badge
                variant="outline"
                className={
                  request.receivedAt
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "text-muted-foreground"
                }
              >
                {request.receivedAt ? `✓ Received (${formatDate(request.receivedAt)})` : "Pending: Received"}
              </Badge>
              <Badge
                variant="outline"
                className={
                  request.installedAt
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "text-muted-foreground"
                }
              >
                {request.installedAt ? `✓ Installed (${formatDate(request.installedAt)})` : "Pending: Installed"}
              </Badge>
              <Badge
                variant="outline"
                className={
                  request.demonstratedAt
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "text-muted-foreground"
                }
              >
                {request.demonstratedAt
                  ? `✓ Demonstration Done (${formatDate(request.demonstratedAt)})`
                  : "Pending: Demonstration"}
              </Badge>
              <Badge
                variant="outline"
                className={
                  request.status === "NOT_SATISFIED"
                    ? "border-rose-300 bg-rose-50 text-rose-800"
                    : request.satisfactionStatus === "SATISFIED"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "text-muted-foreground"
                }
              >
                {request.status === "NOT_SATISFIED"
                  ? "Not Satisfied"
                  : request.satisfactionStatus === "SATISFIED"
                    ? `✓ Satisfied${request.satisfiedAt ? ` (${formatDate(request.satisfiedAt)})` : ""}`
                    : "Pending: Satisfaction"}
              </Badge>
            </div>
          </CardContent>
        </Card>
      )}

      {hasReceipt && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Receipt className="h-4 w-4 text-emerald-600" />
              Purchase Receipt / Vendor Bill
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1.5">
            <div className="flex flex-wrap items-center gap-4">
              <a
                href={request.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary underline font-medium"
              >
                {request.receiptFileName ?? "View Purchase Receipt"}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              {typeof request.receiptAmount === "number" && (
                <span>
                  Amount Paid:{" "}
                  <strong className="text-foreground">{formatCurrency(request.receiptAmount)}</strong>
                </span>
              )}
            </div>
            {request.receiptUploadedByName && (
              <p className="text-xs text-muted-foreground">
                Uploaded by {request.receiptUploadedByName}
                {request.receiptUploadedAt ? ` on ${formatDate(request.receiptUploadedAt)}` : ""}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
