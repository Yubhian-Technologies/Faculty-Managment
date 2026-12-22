"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { GrnForm } from "@/components/shared/indent/GrnForm";
import { GrnDetailsCard } from "@/components/shared/indent/GrnDetailsCard";
import { PurchaseOrderDetailsCard } from "@/components/shared/indent/PurchaseOrderDetailsCard";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  indentItemsTotal,
  type IndentGrnDetails,
  type IndentRequest,
} from "@/types";
import { IndentForm } from "../IndentForm";

export default function HodIndentDetailPage() {
  const params = useParams<{ id: string }>();
  const [request, setRequest] = useState<IndentRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isActing, setIsActing] = useState(false);

  // Not Satisfied reason box state
  const [showNotSatisfiedForm, setShowNotSatisfiedForm] = useState(false);
  const [notSatisfiedReason, setNotSatisfiedReason] = useState("");

  // GRN upload state
  const [isUploadingGrn, setIsUploadingGrn] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/college/indent-requests/${params.id}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { request: IndentRequest };
      setRequest(data.request);
    } catch {
      toast({ variant: "destructive", title: "Unable to load indent details" });
    } finally {
      setIsLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(action: string, extra?: Record<string, unknown>, successMsg?: string) {
    setIsActing(true);
    try {
      const res = await fetch(`/api/college/indent-requests/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(extra ?? {}) }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({ variant: "success", title: successMsg ?? "Status updated" });
      setShowNotSatisfiedForm(false);
      setNotSatisfiedReason("");
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to update",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsActing(false);
    }
  }

  async function handleSubmitNotSatisfied() {
    if (!notSatisfiedReason.trim()) {
      toast({ variant: "destructive", title: "Enter the reason you are not satisfied" });
      return;
    }
    await runAction(
      "MARK_NOT_SATISFIED",
      { remarks: notSatisfiedReason.trim() },
      "Marked as Not Satisfied and shared with Principal / VP & concerned department"
    );
  }

  async function handleUploadGrn({ grnDetails, file }: { grnDetails: IndentGrnDetails; file: File | null }) {
    setIsUploadingGrn(true);
    try {
      let grnUrl: string | undefined;
      let grnFileName: string | undefined;

      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        const uploadRes = await fetch("/api/upload/purchase-grn", { method: "POST", body: fd });
        if (!uploadRes.ok) {
          const err = (await uploadRes.json()) as { error?: string };
          throw new Error(err.error ?? "GRN file upload failed");
        }
        const uploaded = (await uploadRes.json()) as { url: string; fileName: string };
        grnUrl = uploaded.url;
        grnFileName = uploaded.fileName;
      }

      const res = await fetch(`/api/college/indent-requests/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPLOAD_GRN",
          grnNumber: grnDetails.grnNo,
          grnMessage: grnDetails.narration,
          grnDetails,
          ...(grnUrl ? { grnUrl, grnFileName } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to submit GRN");
      }

      toast({ variant: "success", title: "GRN prepared and sent to Principal / VP for acceptance" });
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "GRN submission failed",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsUploadingGrn(false);
    }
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
        <Link href="/hod/indents">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Indents
          </Button>
        </Link>
        <p className="text-sm text-muted-foreground">Indent request not found.</p>
      </div>
    );
  }

  if (isEditing && request.status === "RETURNED_TO_HOD") {
    return (
      <div className="space-y-6">
        <PageHeader
          title={`Edit Indent: ${request.title}`}
          description="Revise your indent and resubmit to Principal / VP for verification."
          actions={
            <Button variant="outline" size="sm" onClick={() => setIsEditing(false)}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Cancel Edit
            </Button>
          }
        />
        <IndentForm
          editingRequest={request}
          onCancel={() => setIsEditing(false)}
          onSaved={() => {
            setIsEditing(false);
            void load();
          }}
        />
      </div>
    );
  }

  const isGoods = request.requestType !== "NON_GOODS";
  const lastReturnRemarks =
    request.status === "RETURNED_TO_HOD"
      ? [...(request.history ?? [])].reverse().find((h) => h.action === "RETURNED_TO_HOD" && h.remarks)?.remarks
      : undefined;

  const showGoodsChecklist =
    isGoods &&
    (request.status === "GATE_PASS_ISSUED" ||
      request.status === "GOODS_RECEIVED" ||
      request.status === "GOODS_INSTALLED" ||
      request.status === "DEMO_COMPLETED" ||
      request.status === "NOT_SATISFIED");

  const showNonGoodsChecklist =
    !isGoods && (request.status === "APPROVED" || request.status === "NOT_SATISFIED");

  return (
    <div className="space-y-6">
      <PageHeader
        title={request.title}
        description={`${request.department} · ${request.category} · Total ${formatCurrency(indentItemsTotal(request.items))}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EmergencyIndentBadge isEmergency={isEmergencyIndentRequest(request)} />
            <Badge variant="outline">{INDENT_REQUEST_TYPE_LABELS[request.requestType]}</Badge>
            <IndentStatusBadge status={request.status} />
            <Link href="/hod/indents">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4 mr-1" /> Back
              </Button>
            </Link>
          </div>
        }
      />

      <EmergencyIndentReasonCard request={request} />

      {request.status === "RETURNED_TO_HOD" && (
        <Card className="border-orange-300 bg-orange-50/70">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-orange-900">Returned to HOD for Correction</p>
              {lastReturnRemarks && <p className="text-sm text-orange-800">{lastReturnRemarks}</p>}
            </div>
            <Button size="sm" onClick={() => setIsEditing(true)}>
              <Pencil className="h-4 w-4 mr-1" /> Edit & Resubmit
            </Button>
          </CardContent>
        </Card>
      )}

      {showGoodsChecklist && (
        <Card className="border-blue-200 bg-blue-50/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-blue-600" />
              Delivery, Installation &amp; Satisfaction Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Click each step sequentially as goods arrive and are verified. Purchase Department and Principal / VP see each update live.
            </p>

            {request.status === "NOT_SATISFIED" && request.notSatisfiedReason && (
              <div className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                <div>
                  <p className="font-semibold">Currently Marked Not Satisfied</p>
                  <p className="mt-0.5">Reason: {request.notSatisfiedReason}</p>
                  <p className="text-xs mt-1 text-rose-700">
                    GRN cannot be generated until the issue is resolved and you click Satisfied below.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {request.status === "GATE_PASS_ISSUED" && (
                <Button
                  size="sm"
                  loading={isActing}
                  onClick={() => void runAction("MARK_RECEIVED", undefined, "Goods marked as Received")}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" /> Received
                </Button>
              )}

              {request.status === "GOODS_RECEIVED" && (
                <Button
                  size="sm"
                  loading={isActing}
                  onClick={() => void runAction("MARK_INSTALLED", undefined, "Goods marked as Installed")}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" /> Installed
                </Button>
              )}

              {request.status === "GOODS_INSTALLED" && (
                <Button
                  size="sm"
                  loading={isActing}
                  onClick={() => void runAction("MARK_DEMONSTRATED", undefined, "Demonstration marked Done")}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" /> Demonstration Done
                </Button>
              )}

              {(request.status === "DEMO_COMPLETED" || request.status === "NOT_SATISFIED") && (
                <>
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    loading={isActing}
                    onClick={() =>
                      void runAction("MARK_SATISFIED", undefined, "Marked Satisfied — you can now prepare the GRN")
                    }
                  >
                    <ThumbsUp className="h-4 w-4 mr-1" />
                    {request.status === "NOT_SATISFIED" ? "Satisfied Now (Proceed to GRN)" : "Satisfied"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-rose-300 text-rose-700 hover:bg-rose-50"
                    disabled={isActing}
                    onClick={() => setShowNotSatisfiedForm((v) => !v)}
                  >
                    <ThumbsDown className="h-4 w-4 mr-1" /> Not Satisfied
                  </Button>
                </>
              )}
            </div>

            {showNotSatisfiedForm && (
              <div className="rounded-md border border-rose-300 bg-rose-50/70 p-3 space-y-2">
                <Label className="text-sm font-medium text-rose-900">
                  Reason for Not Satisfied <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  value={notSatisfiedReason}
                  onChange={(e) => setNotSatisfiedReason(e.target.value)}
                  placeholder="Describe what is missing, damaged, or unsatisfactory..."
                  rows={3}
                  disabled={isActing}
                  className="bg-background text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    loading={isActing}
                    onClick={() => void handleSubmitNotSatisfied()}
                  >
                    Submit Not Satisfied Reason
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isActing}
                    onClick={() => setShowNotSatisfiedForm(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showNonGoodsChecklist && (
        <Card className="border-blue-200 bg-blue-50/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-blue-600" />
              Work Completion &amp; Satisfaction
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Once Finance clears reimbursement and the work completes, confirm whether the work is Satisfied or Not Satisfied.
            </p>

            {request.status === "NOT_SATISFIED" && request.notSatisfiedReason && (
              <div className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                <div>
                  <p className="font-semibold">Currently Marked Not Satisfied</p>
                  <p className="mt-0.5">Reason: {request.notSatisfiedReason}</p>
                  <p className="text-xs mt-1 text-rose-700">
                    The Satisfied button remains available below until the issue is resolved.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                loading={isActing}
                onClick={() =>
                  void runAction("MARK_SATISFIED", undefined, "Work marked Satisfied — prepare GRN below")
                }
              >
                <ThumbsUp className="h-4 w-4 mr-1" />
                {request.status === "NOT_SATISFIED" ? "Work Done — Satisfied Now" : "Work Done — Satisfied"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-rose-300 text-rose-700 hover:bg-rose-50"
                disabled={isActing}
                onClick={() => setShowNotSatisfiedForm((v) => !v)}
              >
                <ThumbsDown className="h-4 w-4 mr-1" /> Not Satisfied
              </Button>
            </div>

            {showNotSatisfiedForm && (
              <div className="rounded-md border border-rose-300 bg-rose-50/70 p-3 space-y-2">
                <Label className="text-sm font-medium text-rose-900">
                  Reason for Not Satisfied <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  value={notSatisfiedReason}
                  onChange={(e) => setNotSatisfiedReason(e.target.value)}
                  placeholder="Describe what was incomplete or unsatisfactory..."
                  rows={3}
                  disabled={isActing}
                  className="bg-background text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    loading={isActing}
                    onClick={() => void handleSubmitNotSatisfied()}
                  >
                    Submit Not Satisfied Reason
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isActing}
                    onClick={() => setShowNotSatisfiedForm(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {request.status === "AWAITING_GRN" && (
        <Card className="border-emerald-200 bg-emerald-50/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-600" />
              Prepare Goods Receipt Note (GRN)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <GrnForm request={request} isSubmitting={isUploadingGrn} onSubmit={handleUploadGrn} />
          </CardContent>
        </Card>
      )}

      {request.status !== "AWAITING_GRN" && (
        <GrnDetailsCard
          request={request}
          canPrint={request.status === "COMPLETED" || !!request.grnAcceptedAt}
        />
      )}

      <IndentOrderTimeline
        request={request}
        viewerRole="HOD"
        onHodEditResubmit={() => setIsEditing(true)}
      />

      {(!!request.poApprovedAt ||
        ["PO_APPROVED", "GOODS_PURCHASED", "GATE_PASS_ISSUED", "GOODS_RECEIVED", "GOODS_INSTALLED", "DEMO_COMPLETED", "NOT_SATISFIED", "AWAITING_GRN", "GRN_PENDING_PRINCIPAL", "COMPLETED"].includes(request.status)) && (
        <PurchaseOrderDetailsCard request={request} />
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Requested Items</CardTitle>
        </CardHeader>
        <CardContent>
          <IndentItemsTable items={request.items} readOnly />
        </CardContent>
      </Card>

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
