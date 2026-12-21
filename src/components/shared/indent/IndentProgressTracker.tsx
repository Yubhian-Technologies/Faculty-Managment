"use client";

import { AlertTriangle, CheckCircle2, Circle, ExternalLink, FileCheck2, Truck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

export function IndentProgressTracker({ request }: { request: IndentRequest }) {
  const isGoods = request.requestType !== "NON_GOODS";
  const hasDeliveryInfo =
    !!request.gatePassNumber ||
    !!request.receivedAt ||
    !!request.installedAt ||
    !!request.demonstratedAt ||
    !!request.satisfactionStatus ||
    !!request.grnNumber;

  if (!hasDeliveryInfo) return null;

  const goodsSteps = [
    { label: "Received", done: !!request.receivedAt, by: request.receivedByName, at: request.receivedAt },
    { label: "Installed", done: !!request.installedAt, by: request.installedByName, at: request.installedAt },
    { label: "Demonstration Done", done: !!request.demonstratedAt, by: request.demonstratedByName, at: request.demonstratedAt },
  ];

  return (
    <div className="space-y-4">
      {isGoods && request.gatePassNumber && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="h-4 w-4 text-sky-600" />
              Gate Pass Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">Gate Pass #{request.gatePassNumber}</span>
              {request.gatePassDispatchDate && (
                <Badge variant="outline">Dispatched: {request.gatePassDispatchDate}</Badge>
              )}
            </div>
            {request.gatePassRemarks && <p className="text-muted-foreground">{request.gatePassRemarks}</p>}
            <p className="text-xs text-muted-foreground">
              Issued by {request.gatePassIssuedByName ?? "Purchase Dept"}
              {request.gatePassIssuedAt ? ` on ${formatDate(request.gatePassIssuedAt)}` : ""}
            </p>
            {request.gatePassUrl && (
              <a
                href={request.gatePassUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline"
              >
                {request.gatePassFileName ?? "View Gate Pass"} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </CardContent>
        </Card>
      )}

      {(isGoods && (request.gatePassNumber || request.receivedAt || request.installedAt || request.demonstratedAt)) ||
      request.satisfactionStatus ? (
        <Card className={request.satisfactionStatus === "NOT_SATISFIED" ? "border-rose-300" : undefined}>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between gap-2 flex-wrap">
              <span>{isGoods ? "Department Delivery & Verification Progress" : "Work Completion & Satisfaction"}</span>
              {request.satisfactionStatus === "SATISFIED" && (
                <Badge variant="outline" className="bg-green-100 text-green-800 border-green-200">
                  Satisfied
                </Badge>
              )}
              {request.satisfactionStatus === "NOT_SATISFIED" && (
                <Badge variant="destructive">Not Satisfied (Pending)</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {isGoods && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {goodsSteps.map((s) => (
                  <div
                    key={s.label}
                    className={`rounded-lg border p-2.5 flex items-start gap-2 ${
                      s.done ? "border-emerald-200 bg-emerald-50/50" : "border-muted bg-muted/20"
                    }`}
                  >
                    {s.done ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-xs">{s.label}</p>
                      {s.done && s.at && (
                        <p className="text-[11px] text-muted-foreground truncate">
                          {s.by ?? "HOD"} · {formatDate(s.at)}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {request.satisfactionStatus === "NOT_SATISFIED" && (
              <div className="rounded-md border border-rose-300/60 bg-rose-50 p-3 space-y-1">
                <p className="text-xs font-semibold text-rose-800 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  HOD Reported Not Satisfied — Resolution Pending
                </p>
                {request.notSatisfiedReason && (
                  <p className="text-sm text-rose-900">{request.notSatisfiedReason}</p>
                )}
                {request.notSatisfiedAt && (
                  <p className="text-xs text-rose-700">
                    Reported by {request.notSatisfiedByName ?? "HOD"} on {formatDate(request.notSatisfiedAt)}
                  </p>
                )}
              </div>
            )}

            {request.satisfactionStatus === "SATISFIED" && request.satisfiedAt && (
              <p className="text-xs text-emerald-700 font-medium">
                Marked Satisfied by {request.satisfiedByName ?? "HOD"} on {formatDate(request.satisfiedAt)}
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {(request.grnNumber || request.grnUploadedByName) && (
        <Card className={request.status === "COMPLETED" ? "border-green-200" : "border-amber-200"}>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-emerald-600" />
                Goods Received Note (GRN)
              </span>
              {request.grnAcceptedAt ? (
                <Badge variant="outline" className="bg-green-100 text-green-800 border-green-200">
                  Accepted &amp; Completed
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-200">
                  Pending Principal / VP Acceptance
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-medium">GRN #{request.grnNumber}</p>
            {request.grnMessage && <p className="text-muted-foreground">{request.grnMessage}</p>}
            <p className="text-xs text-muted-foreground">
              Prepared by {request.grnUploadedByName ?? "HOD"}
              {request.grnUploadedAt ? ` on ${formatDate(request.grnUploadedAt)}` : ""}
            </p>
            {request.grnAcceptedAt && (
              <p className="text-xs text-emerald-700 font-medium">
                Accepted by {request.grnAcceptedByName ?? "Principal"} on {formatDate(request.grnAcceptedAt)}
              </p>
            )}
            {request.grnUrl && (
              <a
                href={request.grnUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline"
              >
                {request.grnFileName ?? "View GRN Document"} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
