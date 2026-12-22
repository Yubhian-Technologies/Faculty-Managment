"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import {
  EmergencyIndentBadge,
  EmergencyIndentReasonCard,
  isEmergencyIndentRequest,
} from "@/components/shared/indent/EmergencyIndentBanner";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import { QuotationsForm } from "@/components/shared/indent/QuotationsForm";
import { IndentOrderTimeline } from "@/components/shared/indent/IndentOrderTimeline";
import { GrnDetailsCard } from "@/components/shared/indent/GrnDetailsCard";
import { PurchaseOrderDetailsCard } from "@/components/shared/indent/PurchaseOrderDetailsCard";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  indentItemsTotal,
  type IndentItem,
  type IndentRequest,
} from "@/types";

export default function PrincipalIndentDetailPage() {
  const params = useParams<{ id: string }>();
  const [request, setRequest] = useState<IndentRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActing, setIsActing] = useState(false);
  const [mode, setMode] = useState<"idle" | "return" | "reject" | "return_grn">("idle");
  const [remarks, setRemarks] = useState("");

  // Editable fields when returned to Principal / VP from Purchase Dept or Finance
  const [editTitle, setEditTitle] = useState("");
  const [editItems, setEditItems] = useState<IndentItem[]>([]);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/college/indent-requests/${params.id}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { request: IndentRequest };
      setRequest(data.request);
      setEditTitle(data.request.title ?? "");
      setEditItems(data.request.items ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load indent details" });
    } finally {
      setIsLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: string, payload?: Record<string, unknown>, successMsg?: string) {
    setIsActing(true);
    try {
      const res = await fetch(`/api/college/indent-requests/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(payload ?? {}) }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({ variant: "success", title: successMsg ?? "Indent updated" });
      setMode("idle");
      setRemarks("");
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Action failed",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsActing(false);
    }
  }

  async function handleResendReturned() {
    const cleaned = editItems.filter((i) => i.description.trim());
    if (!editTitle.trim() || cleaned.length === 0 || cleaned.some((i) => !(i.quantity > 0))) {
      toast({ variant: "destructive", title: "Provide a title and valid line items before resending" });
      return;
    }
    await act(
      "RESEND",
      {
        title: editTitle.trim(),
        items: cleaned,
        ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
      },
      request?.requestType === "GOODS"
        ? "Fixed & resent to Purchase Department"
        : "Fixed & resent to Finance"
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  if (!request) {
    return (
      <div className="space-y-4">
        <Link href="/principal/indents">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Indents
          </Button>
        </Link>
        <p className="text-sm text-muted-foreground">Indent request not found.</p>
      </div>
    );
  }

  const isGoods = request.requestType !== "NON_GOODS";
  const isEmergency = isEmergencyIndentRequest(request);
  const alreadyApprovedByMgmt =
    !!request.managementApprovedAt ||
    (request.history ?? []).some(
      (h) => h.action === "PENDING_PURCHASE_REVIEW" || h.action === "PENDING_FINANCE_REVIEW"
    );
  const sendToManagement = isEmergency && !alreadyApprovedByMgmt;
  const lastReturnReason =
    request.status === "RETURNED_TO_PRINCIPAL"
      ? [...(request.history ?? [])]
          .reverse()
          .find((h) => h.action === "RETURNED_TO_PRINCIPAL" && h.remarks)?.remarks
      : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title={request.title}
        description={`${request.department} · ${request.category} · Raised by ${request.hodName} · Total ${formatCurrency(indentItemsTotal(request.items))}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EmergencyIndentBadge isEmergency={isEmergency} />
            <Badge variant="outline">{INDENT_REQUEST_TYPE_LABELS[request.requestType]}</Badge>
            <IndentStatusBadge status={request.status} />
            <Link href="/principal/indents">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4 mr-1" /> Back
              </Button>
            </Link>
          </div>
        }
      />

      <EmergencyIndentReasonCard request={request} />

      {request.status === "PENDING_PRINCIPAL_VERIFICATION" && (
        <Card className="border-amber-300 bg-amber-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Principal / Vice Principal Verification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              {sendToManagement
                ? "Submitting forwards this Emergency Budget Indent to Management for emergency approval."
                : isGoods
                  ? "Accepting forwards this Goods indent to the Purchase Department for verification and quotations."
                  : "Accepting forwards this Non-Goods indent directly to Finance for payment clearance."}
            </p>

            {mode === "idle" ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  loading={isActing}
                  onClick={() =>
                    void act(
                      "VERIFY",
                      undefined,
                      sendToManagement
                        ? "Submitted to Management for emergency approval"
                        : isGoods
                          ? "Accepted & sent to Purchase Department"
                          : "Accepted & sent to Finance"
                    )
                  }
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" />
                  {sendToManagement
                    ? "Submit to Management"
                    : isGoods
                      ? "Accept & Send to Purchase Dept"
                      : "Accept & Send to Finance"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-orange-300 text-orange-700 hover:bg-orange-50"
                  disabled={isActing}
                  onClick={() => setMode("return")}
                >
                  <RotateCcw className="h-4 w-4 mr-1" /> Return to HOD
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={isActing}
                  onClick={() => setMode("reject")}
                >
                  <XCircle className="h-4 w-4 mr-1" /> Reject (Cancel)
                </Button>
              </div>
            ) : (
              <div
                className={`space-y-2 rounded-md border p-3 ${
                  mode === "reject" ? "border-red-300 bg-red-50" : "border-orange-300 bg-orange-50"
                }`}
              >
                <Label className="text-sm font-medium">
                  {mode === "reject" ? "Cancellation Reason *" : "Reason for Returning to HOD *"}
                </Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Write clear remarks..."
                  rows={2}
                  disabled={isActing}
                  className="bg-background text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={mode === "reject" ? "destructive" : "default"}
                    className={mode === "return" ? "bg-orange-600 hover:bg-orange-700 text-white" : undefined}
                    loading={isActing}
                    onClick={() => {
                      if (!remarks.trim()) {
                        toast({ variant: "destructive", title: "Remarks are required" });
                        return;
                      }
                      void act(
                        mode === "reject" ? "REJECT" : "RETURN",
                        { remarks: remarks.trim() },
                        mode === "reject" ? "Indent cancelled" : "Returned to HOD"
                      );
                    }}
                  >
                    Confirm {mode === "reject" ? "Cancel Indent" : "Return to HOD"}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={isActing} onClick={() => setMode("idle")}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {request.status === "RETURNED_TO_PRINCIPAL" && (
        <Card className="border-orange-300 bg-orange-50/50">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Returned to Principal / VP — Fix &amp; Resend
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {lastReturnReason && (
              <div className="rounded-md border border-orange-300 bg-orange-100/60 p-3 text-sm text-orange-950">
                <span className="font-semibold">Returned with reason: </span>
                {lastReturnReason}
              </div>
            )}

            <div className="space-y-2">
              <Label>Indent Title</Label>
              <Input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                disabled={isActing}
                className="bg-background"
              />
            </div>

            <IndentItemsTable items={editItems} onChange={setEditItems} />

            {mode === "idle" ? (
              <div className="space-y-3 pt-2 border-t">
                <div className="space-y-1.5">
                  <Label>Remarks / Note on Fix (Optional for Resend, Required for Return/Reject)</Label>
                  <Textarea
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Explain what was updated, or reason if returning to HOD / cancelling..."
                    rows={2}
                    disabled={isActing}
                    className="bg-background text-sm"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" loading={isActing} onClick={() => void handleResendReturned()}>
                    <Send className="h-4 w-4 mr-1" />
                    {sendToManagement
                      ? "Fix & Resubmit to Management"
                      : isGoods
                        ? "Fix & Resubmit to Purchase Dept"
                        : "Fix & Resubmit to Finance"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-orange-300 text-orange-700 hover:bg-orange-50"
                    disabled={isActing}
                    onClick={() => {
                      if (!remarks.trim()) {
                        toast({ variant: "destructive", title: "Enter remarks to return to HOD" });
                        return;
                      }
                      void act("RETURN", { remarks: remarks.trim() }, "Returned to HOD");
                    }}
                  >
                    <RotateCcw className="h-4 w-4 mr-1" /> Return to HOD
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={isActing}
                    onClick={() => {
                      if (!remarks.trim()) {
                        toast({ variant: "destructive", title: "Enter cancellation remarks" });
                        return;
                      }
                      void act("REJECT", { remarks: remarks.trim() }, "Indent cancelled");
                    }}
                  >
                    <XCircle className="h-4 w-4 mr-1" /> Reject
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      {request.status === "GRN_PENDING_PRINCIPAL" && (
        <Card className="border-emerald-300 bg-emerald-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-600" />
              GRN Pending Principal Acceptance
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              <span className="font-medium">GRN Number:</span> {request.grnNumber}
            </p>
            {request.grnMessage && (
              <p className="text-muted-foreground">{request.grnMessage}</p>
            )}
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
            <p className="text-xs text-muted-foreground">
              Prepared by {request.grnUploadedByName}
              {request.grnUploadedAt ? ` on ${formatDate(request.grnUploadedAt)}` : ""}
            </p>

            {mode !== "return_grn" ? (
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  loading={isActing}
                  onClick={() =>
                    void act(
                      "APPROVE_GRN",
                      undefined,
                      `GRN accepted! Shared as Completed with ${isGoods ? "Purchase Department" : "Finance"}.`
                    )
                  }
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" /> Accept GRN &amp; Complete
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-orange-300 text-orange-700 hover:bg-orange-50"
                  disabled={isActing}
                  onClick={() => setMode("return_grn")}
                >
                  <RotateCcw className="h-4 w-4 mr-1" /> Return GRN to HOD
                </Button>
              </div>
            ) : (
              <div className="rounded-md border border-orange-300 bg-orange-50 p-3 space-y-2">
                <Label className="text-sm font-medium">Reason for Returning GRN *</Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Describe what needs correction in the GRN..."
                  rows={2}
                  disabled={isActing}
                  className="bg-background text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="bg-orange-600 hover:bg-orange-700 text-white"
                    loading={isActing}
                    onClick={() => {
                      if (!remarks.trim()) {
                        toast({ variant: "destructive", title: "Remarks are required" });
                        return;
                      }
                      void act("RETURN_GRN", { remarks: remarks.trim() }, "GRN returned to HOD");
                    }}
                  >
                    Confirm Return GRN
                  </Button>
                  <Button size="sm" variant="ghost" disabled={isActing} onClick={() => setMode("idle")}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <IndentOrderTimeline request={request} viewerRole="PRINCIPAL" />

      {(!!request.poApprovedAt ||
        ["PO_APPROVED", "GOODS_PURCHASED", "GATE_PASS_ISSUED", "GOODS_RECEIVED", "GOODS_INSTALLED", "DEMO_COMPLETED", "NOT_SATISFIED", "AWAITING_GRN", "GRN_PENDING_PRINCIPAL", "COMPLETED"].includes(request.status)) && (
        <PurchaseOrderDetailsCard request={request} />
      )}

      <GrnDetailsCard request={request} />

      {request.status !== "RETURNED_TO_PRINCIPAL" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Requested Items · {formatCurrency(indentItemsTotal(request.items))}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <IndentItemsTable items={request.items} readOnly />
          </CardContent>
        </Card>
      )}

      {isGoods && request.quotations && request.quotations.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Vendor Quotations</CardTitle>
          </CardHeader>
          <CardContent>
            <QuotationsForm
              quotations={request.quotations}
              selectedQuotationId={request.selectedQuotationId}
              readOnly
            />
          </CardContent>
        </Card>
      )}

      {request.receiptUrl && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Purchase Receipt</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1">
            <div className="flex flex-wrap items-center gap-4">
              <a
                href={request.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary underline font-medium"
              >
                {request.receiptFileName ?? "View Receipt"}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              {typeof request.receiptAmount === "number" && (
                <span>Amount Paid: {formatCurrency(request.receiptAmount)}</span>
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
