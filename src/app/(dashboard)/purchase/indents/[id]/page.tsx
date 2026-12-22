"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Receipt,
  RotateCcw,
  Send,
  Truck,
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
import { FileUpload } from "@/components/shared/FileUpload";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import {
  EmergencyIndentBadge,
  EmergencyIndentReasonCard,
} from "@/components/shared/indent/EmergencyIndentBanner";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import { QuotationsForm } from "@/components/shared/indent/QuotationsForm";
import {
  PurchaseOrderForm,
  createInitialPurchaseOrder,
} from "@/components/shared/indent/PurchaseOrderForm";
import { PurchaseOrderDetailsCard } from "@/components/shared/indent/PurchaseOrderDetailsCard";
import { GrnDetailsCard } from "@/components/shared/indent/GrnDetailsCard";
import { parseNumberAndDate } from "@/components/shared/indent/NumberAndDateField";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { useAuthStore } from "@/store/authStore";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  indentItemsTotal,
  type IndentPurchaseOrder,
  type IndentQuotation,
  type IndentRequest,
} from "@/types";

export default function PurchaseIndentDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const queryCollegeId = searchParams.get("collegeId");

  const apiPath = useCallback(
    (path: string): string => {
      if (useAuthStore.getState().selectedCollegeId || !queryCollegeId || path.includes("collegeId=")) {
        return path;
      }
      const sep = path.includes("?") ? "&" : "?";
      return `${path}${sep}collegeId=${encodeURIComponent(queryCollegeId)}`;
    },
    [queryCollegeId]
  );

  const [request, setRequest] = useState<IndentRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActing, setIsActing] = useState(false);

  // Review / Return / Reject remarks
  const [mode, setMode] = useState<"idle" | "return" | "reject">("idle");
  const [remarks, setRemarks] = useState("");

  // Quotations state
  const [quotations, setQuotations] = useState<IndentQuotation[]>([]);
  const [selectedQuotationId, setSelectedQuotationId] = useState<string>("");

  // Receipt upload state (between PO approval & Gate Pass)
  const [receiptAmount, setReceiptAmount] = useState<string>("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);
  const [isSubmittingPo, setIsSubmittingPo] = useState(false);

  // Gate Pass state
  const [gatePassNumber, setGatePassNumber] = useState("");
  const [gatePassDispatchDate, setGatePassDispatchDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [gatePassSupplierName, setGatePassSupplierName] = useState("");
  const [gatePassMaterialName, setGatePassMaterialName] = useState("");
  const [gatePassQuantity, setGatePassQuantity] = useState("");
  const [gatePassVehicleNumber, setGatePassVehicleNumber] = useState("");
  const [gatePassUnloadingPoint, setGatePassUnloadingPoint] = useState("");
  const [gatePassInTime, setGatePassInTime] = useState("");
  const [gatePassOutTime, setGatePassOutTime] = useState("");
  const [gatePassRemarks, setGatePassRemarks] = useState("");
  const [gatePassFile, setGatePassFile] = useState<File | null>(null);
  const [isIssuingGatePass, setIsIssuingGatePass] = useState(false);
  const [purchaseOrder, setPurchaseOrder] = useState<IndentPurchaseOrder | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await collegeFetch(apiPath(`/api/college/indent-requests/${params.id}`));
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { request: IndentRequest };
      const req = data.request;
      setRequest(req);
      setPurchaseOrder((prev) => {
        if (!prev) return createInitialPurchaseOrder(req);
        if (!req.purchaseOrder && prev.selectedQuotation?.id !== req.selectedQuotationId) {
          return createInitialPurchaseOrder(req);
        }
        return prev;
      });
      setQuotations(req.quotations ?? []);
      setSelectedQuotationId(req.selectedQuotationId ?? "");
      const selectedQuote = (req.quotations ?? []).find((q) => q.id === req.selectedQuotationId);
      setReceiptAmount(String(req.purchaseOrder?.netWorth ?? selectedQuote?.price ?? indentItemsTotal(req.items)));
      if (selectedQuote?.vendorName) {
        setGatePassSupplierName((prev) => prev || selectedQuote.vendorName);
      }
      const materialSummary = (req.items ?? []).map((i) => i.description).filter(Boolean).join(", ");
      if (materialSummary) {
        setGatePassMaterialName((prev) => prev || materialSummary);
      }
      const totalQty = (req.items ?? []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
      if (totalQty > 0) {
        setGatePassQuantity((prev) => prev || String(totalQty));
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to load indent details" });
    } finally {
      setIsLoading(false);
    }
  }, [apiPath, params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: string, payload?: Record<string, unknown>, successMsg?: string) {
    setIsActing(true);
    try {
      const res = await collegeFetch(apiPath(`/api/college/indent-requests/${params.id}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(payload ?? {}) }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({ variant: "success", title: successMsg ?? "Updated" });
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

  async function handleSendToFinance() {
    if (quotations.length < 3) {
      toast({ variant: "destructive", title: "Add at least 3 vendor quotations before sending to Finance" });
      return;
    }
    if (!selectedQuotationId) {
      toast({ variant: "destructive", title: "Select the recommended vendor quotation" });
      return;
    }
    await act(
      "SEND_TO_FINANCE",
      { quotations, selectedQuotationId },
      "Quotations sent to Finance for approval"
    );
  }

  async function handleSubmitPurchaseOrder(e: React.FormEvent) {
    e.preventDefault();
    const phNo = (purchaseOrder?.phNo ?? "").trim();
    const contactNo = (purchaseOrder?.contactNo ?? "").trim();
    if (
      !purchaseOrder ||
      !purchaseOrder.address.trim() ||
      !purchaseOrder.supplierAddress.trim() ||
      !parseNumberAndDate(purchaseOrder.reqNoWithDate).numberPart.trim() ||
      !parseNumberAndDate(purchaseOrder.pqNoWithDate).numberPart.trim() ||
      (!phNo && !contactNo && !purchaseOrder.phNoAndContactNo.trim()) ||
      purchaseOrder.items.filter((i) => i.description.trim()).length === 0
    ) {
      toast({
        variant: "destructive",
        title: "Complete the required Purchase Order fields",
        description: "Address, Supplier Address, Req No. with Date, PQ No with Date, at least one of Ph No. or Contact No., and at least one item are required.",
      });
      return;
    }
    if ((phNo && !/^\d{10,12}$/.test(phNo)) || (contactNo && !/^\d{10}$/.test(contactNo))) {
      toast({
        variant: "destructive",
        title: "Invalid phone / contact number",
        description: "Ph No. must be 10–12 digits and Contact No. must be 10 digits (numbers only).",
      });
      return;
    }
    setIsSubmittingPo(true);
    try {
      await act(
        "SUBMIT_PO",
        {
          purchaseOrder: {
            ...purchaseOrder,
            items: purchaseOrder.items.filter((i) => i.description.trim()),
          },
        },
        "Purchase Order shared with Finance for acceptance"
      );
    } finally {
      setIsSubmittingPo(false);
    }
  }

  async function handleUploadReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!receiptFile) {
      toast({ variant: "destructive", title: "Select the purchase receipt/bill file" });
      return;
    }
    setIsUploadingReceipt(true);
    try {
      const fd = new FormData();
      fd.append("file", receiptFile);
      const up = await collegeFetch(apiPath("/api/upload/indent-receipt"), { method: "POST", body: fd });
      if (!up.ok) {
        const err = (await up.json()) as { error?: string };
        throw new Error(err.error ?? "Receipt upload failed");
      }
      const { url, fileName } = (await up.json()) as { url: string; fileName: string };

      const parsedAmount = Number(receiptAmount);
      await act(
        "UPLOAD_RECEIPT",
        {
          receiptUrl: url,
          receiptFileName: fileName,
          ...(Number.isFinite(parsedAmount) && parsedAmount >= 0 ? { receiptAmount: parsedAmount } : {}),
        },
        "Purchase Receipt uploaded & shared with Finance, Principal / VP & HOD. Gate Pass is now open."
      );
      setReceiptFile(null);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Receipt upload failed",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsUploadingReceipt(false);
    }
  }

  async function handleIssueGatePass(e: React.FormEvent) {
    e.preventDefault();
    if (
      !gatePassNumber.trim() ||
      !gatePassSupplierName.trim() ||
      !gatePassMaterialName.trim() ||
      !gatePassQuantity.trim() ||
      !gatePassVehicleNumber.trim() ||
      !gatePassUnloadingPoint.trim()
    ) {
      toast({
        variant: "destructive",
        title: "Fill in all required Gate Pass fields",
        description: "Sl. No., Supplier, Material, Quantity, Vehicle Number, and Unloading Point are required.",
      });
      return;
    }
    setIsIssuingGatePass(true);
    try {
      let receiptUrl: string | undefined;
      let receiptFileName: string | undefined;
      if (receiptFile) {
        const fd = new FormData();
        fd.append("file", receiptFile);
        const upReceipt = await collegeFetch(apiPath("/api/upload/indent-receipt"), { method: "POST", body: fd });
        if (!upReceipt.ok) {
          const err = (await upReceipt.json()) as { error?: string };
          throw new Error(err.error ?? "Receipt upload failed");
        }
        const uploadedR = (await upReceipt.json()) as { url: string; fileName: string };
        receiptUrl = uploadedR.url;
        receiptFileName = uploadedR.fileName;
      }

      let gatePassUrl: string | undefined;
      let gatePassFileName: string | undefined;
      if (gatePassFile) {
        const fd = new FormData();
        fd.append("file", gatePassFile);
        const up = await collegeFetch(apiPath("/api/upload/indent-gate-pass"), { method: "POST", body: fd });
        if (!up.ok) {
          const err = (await up.json()) as { error?: string };
          throw new Error(err.error ?? "Gate pass file upload failed");
        }
        const uploaded = (await up.json()) as { url: string; fileName: string };
        gatePassUrl = uploaded.url;
        gatePassFileName = uploaded.fileName;
      }

      const parsedAmount = Number(receiptAmount);
      await act(
        "ISSUE_GATE_PASS",
        {
          gatePassNumber: gatePassNumber.trim(),
          gatePassDispatchDate,
          gatePassSupplierName: gatePassSupplierName.trim(),
          gatePassMaterialName: gatePassMaterialName.trim(),
          gatePassQuantity: gatePassQuantity.trim(),
          gatePassVehicleNumber: gatePassVehicleNumber.trim(),
          gatePassUnloadingPoint: gatePassUnloadingPoint.trim(),
          ...(gatePassInTime.trim() ? { gatePassInTime: gatePassInTime.trim() } : {}),
          ...(gatePassOutTime.trim() ? { gatePassOutTime: gatePassOutTime.trim() } : {}),
          ...(gatePassRemarks.trim() ? { gatePassRemarks: gatePassRemarks.trim() } : {}),
          ...(gatePassUrl ? { gatePassUrl, gatePassFileName } : {}),
          ...(receiptUrl
            ? {
                receiptUrl,
                receiptFileName,
                ...(Number.isFinite(parsedAmount) && parsedAmount >= 0 ? { receiptAmount: parsedAmount } : {}),
              }
            : {}),
        },
        "Gate Pass issued and dispatched to department"
      );
      setReceiptFile(null);
      setGatePassNumber("");
      setGatePassVehicleNumber("");
      setGatePassUnloadingPoint("");
      setGatePassInTime("");
      setGatePassOutTime("");
      setGatePassRemarks("");
      setGatePassFile(null);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to issue Gate Pass",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsIssuingGatePass(false);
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
        <Link href="/purchase/indents">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Indents
          </Button>
        </Link>
        <p className="text-sm text-muted-foreground">Indent request not found.</p>
      </div>
    );
  }

  const returnRemarks =
    request.status === "RETURNED_TO_PURCHASE"
      ? [...(request.history ?? [])]
          .reverse()
          .find((h) => h.action === "RETURNED_TO_PURCHASE" && h.remarks)?.remarks
      : undefined;

  const canReview = request.status === "PENDING_PURCHASE_REVIEW";
  const canQuote =
    request.status === "PURCHASE_ACCEPTED" || request.status === "RETURNED_TO_PURCHASE";

  const selectedHeaderQuote = (request.quotations ?? []).find((q) => q.id === request.selectedQuotationId);

  return (
    <div className="space-y-6">
      <PageHeader
        title={request.title}
        description={`${request.department} · ${request.category} · Raised by ${request.hodName} · Est. ${formatCurrency(indentItemsTotal(request.items))}${
          selectedHeaderQuote ? ` · Approved/Selected Quote ${formatCurrency(selectedHeaderQuote.price)}` : ""
        }`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EmergencyIndentBadge isEmergency={request.isEmergency} />
            <Badge variant="outline">{INDENT_REQUEST_TYPE_LABELS[request.requestType]}</Badge>
            <IndentStatusBadge status={request.status} />
            <Link href="/purchase/indents">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4 mr-1" /> Back
              </Button>
            </Link>
          </div>
        }
      />

      <EmergencyIndentReasonCard request={request} />

      {request.status === "NOT_SATISFIED" && (
        <Card className="border-rose-300 bg-rose-50/70">
          <CardContent className="p-4 flex items-start gap-2 text-sm text-rose-900">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <p className="font-semibold">Pending — Department Marked Not Satisfied</p>
              {request.notSatisfiedReason && <p className="mt-1">Reason: {request.notSatisfiedReason}</p>}
              <p className="text-xs mt-1 text-rose-700">
                GRN will not be created until the department issue is resolved and HOD clicks Satisfied.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {canReview && (
        <Card className="border-amber-300 bg-amber-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Purchase Department Verification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Verify the Principal-approved items. Accept to begin collecting quotations, Return to Principal / VP with a reason if details need fixing, or Reject.
            </p>
            {mode === "idle" ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  loading={isActing}
                  onClick={() => void act("ACCEPT", undefined, "Indent accepted — collect 3+ vendor quotations")}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1" /> Accept Indent
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-orange-300 text-orange-700 hover:bg-orange-50"
                  disabled={isActing}
                  onClick={() => setMode("return")}
                >
                  <RotateCcw className="h-4 w-4 mr-1" /> Return to Principal / VP
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={isActing}
                  onClick={() => setMode("reject")}
                >
                  <XCircle className="h-4 w-4 mr-1" /> Reject
                </Button>
              </div>
            ) : (
              <div
                className={`space-y-2 rounded-md border p-3 ${
                  mode === "reject" ? "border-red-300 bg-red-50" : "border-orange-300 bg-orange-50"
                }`}
              >
                <Label className="text-sm font-medium">
                  {mode === "reject" ? "Rejection Reason *" : "Reason for Returning to Principal / VP *"}
                </Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Write clear reason..."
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
                        mode === "reject" ? "Indent rejected" : "Returned to Principal / VP"
                      );
                    }}
                  >
                    Confirm {mode === "reject" ? "Reject" : "Return"}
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

      {canQuote && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              {request.status === "RETURNED_TO_PURCHASE"
                ? "Returned by Finance — Revise Quotations or Return to Principal / VP"
                : "Collect Vendor Quotations (Minimum 3) & Send to Finance"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {returnRemarks && (
              <div className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm text-orange-900">
                <span className="font-semibold">Finance Return Remarks: </span>
                {returnRemarks}
              </div>
            )}

            <QuotationsForm
              quotations={quotations}
              indentItems={request.items}
              selectedQuotationId={selectedQuotationId}
              onChange={setQuotations}
              onSelectedChange={setSelectedQuotationId}
            />

            {mode === "idle" ? (
              <div className="flex flex-wrap gap-2 pt-2 border-t">
                <Button size="sm" loading={isActing} onClick={() => void handleSendToFinance()}>
                  <Send className="h-4 w-4 mr-1" /> Send Quotations to Finance
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-orange-300 text-orange-700 hover:bg-orange-50"
                  disabled={isActing}
                  onClick={() => setMode("return")}
                >
                  <RotateCcw className="h-4 w-4 mr-1" /> Return to Principal / VP
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={isActing}
                  onClick={() => setMode("reject")}
                >
                  <XCircle className="h-4 w-4 mr-1" /> Reject
                </Button>
              </div>
            ) : (
              <div
                className={`space-y-2 rounded-md border p-3 ${
                  mode === "reject" ? "border-red-300 bg-red-50" : "border-orange-300 bg-orange-50"
                }`}
              >
                <Label className="text-sm font-medium">
                  {mode === "reject" ? "Rejection Reason *" : "Reason for Returning to Principal / VP *"}
                </Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Write clear reason..."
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
                        mode === "reject" ? "Indent rejected" : "Returned to Principal / VP"
                      );
                    }}
                  >
                    Confirm {mode === "reject" ? "Reject" : "Return"}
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

      {(request.status === "APPROVED" ||
        request.status === "PO_RETURNED_TO_PURCHASE" ||
        (request.status === "GOODS_PURCHASED" && !request.poApprovedAt)) &&
        purchaseOrder && (
        <Card className={request.status === "PO_RETURNED_TO_PURCHASE" ? "border-orange-300 bg-orange-50/40" : "border-green-300 bg-green-50/40"}>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="h-4 w-4 text-green-600" />
              {request.status === "PO_RETURNED_TO_PURCHASE"
                ? "Purchase Order Returned by Finance — Correct & Resend"
                : "Quotations Approved — Prepare Purchase Order (PO)"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleSubmitPurchaseOrder(e)} className="space-y-4">
              {request.status === "PO_RETURNED_TO_PURCHASE" && (
                <div className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm text-orange-950">
                  <span className="font-semibold">Finance Return Reason: </span>
                  {request.poReturnedReason ||
                    [...(request.history ?? [])]
                      .reverse()
                      .find((h) => h.action === "PO_RETURNED_TO_PURCHASE" && h.remarks)?.remarks ||
                    "Please review and update the Purchase Order."}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Fill the Purchase Order details and share with Finance. Once Finance accepts the PO, it will be shared with HOD &amp; Principal / VP and Gate Pass will open directly.
              </p>
              <PurchaseOrderForm
                value={purchaseOrder}
                onChange={setPurchaseOrder}
                disabled={isSubmittingPo}
              />
              <Button type="submit" loading={isSubmittingPo}>
                <Send className="h-4 w-4 mr-1" />
                {request.status === "PO_RETURNED_TO_PURCHASE"
                  ? "Resend Purchase Order to Finance"
                  : "Send Purchase Order to Finance"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {request.status === "PO_PENDING_FINANCE" && (
        <Card className="border-blue-200 bg-blue-50/40">
          <CardContent className="p-4 flex items-start gap-2.5 text-sm text-blue-900">
            <Clock className="h-4 w-4 shrink-0 mt-0.5 text-blue-600" />
            <div>
              <p className="font-semibold">Purchase Order Sent to Finance — Awaiting Acceptance</p>
              <p className="text-xs text-blue-800 mt-0.5">
                Once Finance accepts this Purchase Order, Gate Pass entry opens automatically and the PO is shared with HOD &amp; Principal / VP.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {request.status === "PO_APPROVED" && !request.receiptUrl && (
        <Card className="border-emerald-300 bg-emerald-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Receipt className="h-4 w-4 text-emerald-600" />
              Purchase Order Approved — Upload Purchase Receipt
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleUploadReceipt(e)} className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Upload the purchase bill/receipt to share with Finance, Principal / VP, and HOD. Once uploaded, Gate Pass preparation opens.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Actual Bill / Receipt Amount (INR)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={receiptAmount}
                    onChange={(e) => setReceiptAmount(e.target.value)}
                    disabled={isUploadingReceipt}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Bill / Receipt File (PDF or Image) <span className="text-destructive">*</span>
                  </Label>
                  <FileUpload
                    accept=".pdf,.jpg,.jpeg,.png"
                    label="Select purchase receipt"
                    onFileSelect={setReceiptFile}
                    disabled={isUploadingReceipt}
                  />
                </div>
              </div>
              <Button type="submit" loading={isUploadingReceipt}>
                Upload Receipt &amp; Proceed to Gate Pass
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {((request.status === "GOODS_PURCHASED" && !!request.poApprovedAt) ||
        (request.status === "PO_APPROVED" && !!request.receiptUrl)) && (
        <Card className="border-sky-300 bg-sky-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="h-4 w-4 text-sky-600" />
              Prepare &amp; Issue Gate Pass
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleIssueGatePass(e)} className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Purchase Order and Receipt are complete. Fill the Gate Pass to dispatch goods to {request.department}.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>
                    Sl. No. <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassNumber}
                    onChange={(e) => setGatePassNumber(e.target.value)}
                    placeholder="e.g. GP-2026-089"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Date <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    type="date"
                    value={gatePassDispatchDate}
                    onChange={(e) => setGatePassDispatchDate(e.target.value)}
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Name of the Supplier <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassSupplierName}
                    onChange={(e) => setGatePassSupplierName(e.target.value)}
                    placeholder="Vendor / Supplier name"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>
                    Name of the Material <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassMaterialName}
                    onChange={(e) => setGatePassMaterialName(e.target.value)}
                    placeholder="Material / Equipment description"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Quantity <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassQuantity}
                    onChange={(e) => setGatePassQuantity(e.target.value)}
                    placeholder="e.g. 5 Units"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Vehicle Number <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassVehicleNumber}
                    onChange={(e) => setGatePassVehicleNumber(e.target.value)}
                    placeholder="e.g. AP 39 AB 1234"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    Unloading Point <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    value={gatePassUnloadingPoint}
                    onChange={(e) => setGatePassUnloadingPoint(e.target.value)}
                    placeholder="e.g. Main Store / Block A / Ground Floor"
                    disabled={isIssuingGatePass}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>In Time</Label>
                    <Input
                      type="time"
                      value={gatePassInTime}
                      onChange={(e) => setGatePassInTime(e.target.value)}
                      disabled={isIssuingGatePass}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Out Time</Label>
                    <Input
                      type="time"
                      value={gatePassOutTime}
                      onChange={(e) => setGatePassOutTime(e.target.value)}
                      disabled={isIssuingGatePass}
                    />
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Other Information (if any)</Label>
                <Textarea
                  value={gatePassRemarks}
                  onChange={(e) => setGatePassRemarks(e.target.value)}
                  placeholder="Security gate notes, driver phone, handover instructions..."
                  rows={2}
                  disabled={isIssuingGatePass}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Gate Pass Document Scan (Optional)</Label>
                <FileUpload
                  accept=".pdf,.jpg,.jpeg,.png"
                  label="Attach Gate Pass PDF/image (optional)"
                  onFileSelect={setGatePassFile}
                  disabled={isIssuingGatePass}
                />
              </div>
              <Button type="submit" loading={isIssuingGatePass}>
                Issue Gate Pass &amp; Dispatch to Department
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {request.status !== "APPROVED" &&
        request.status !== "PO_RETURNED_TO_PURCHASE" &&
        !(request.status === "GOODS_PURCHASED" && !request.poApprovedAt) && (
        <PurchaseOrderDetailsCard request={request} />
      )}

      {request.gatePassNumber && (
        <Card>
          <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="h-4 w-4 text-sky-600" />
              Gate Pass &amp; Delivery Status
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
                  {request.gatePassFileName ?? "View Gate Pass"}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline" className={request.receivedAt ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "text-muted-foreground"}>
                {request.receivedAt ? "✓ Received" : "Pending: Received"}
              </Badge>
              <Badge variant="outline" className={request.installedAt ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "text-muted-foreground"}>
                {request.installedAt ? "✓ Installed" : "Pending: Installed"}
              </Badge>
              <Badge variant="outline" className={request.demonstratedAt ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "text-muted-foreground"}>
                {request.demonstratedAt ? "✓ Demonstration Done" : "Pending: Demonstration"}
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
                  ? "Pending: Not Satisfied"
                  : request.satisfactionStatus === "SATISFIED"
                    ? "✓ Satisfied"
                    : "Pending: Satisfaction"}
              </Badge>
              <Badge variant="outline" className={request.status === "COMPLETED" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "text-muted-foreground"}>
                {request.status === "COMPLETED"
                  ? `✓ Completed (GRN #${request.grnNumber ?? ""})`
                  : request.grnNumber
                    ? `Pending: Principal GRN Acceptance (#${request.grnNumber})`
                    : "Pending: GRN"}
              </Badge>
            </div>
          </CardContent>
        </Card>
      )}

      {(request.status === "COMPLETED" || !!request.grnAcceptedAt) && (
        <GrnDetailsCard request={request} />
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Requested Items</CardTitle>
        </CardHeader>
        <CardContent>
          <IndentItemsTable items={request.items} readOnly />
        </CardContent>
      </Card>

      {!canQuote && request.quotations && request.quotations.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Vendor Quotations</CardTitle>
          </CardHeader>
          <CardContent>
            <QuotationsForm
              quotations={request.quotations}
              indentItems={request.items}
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
