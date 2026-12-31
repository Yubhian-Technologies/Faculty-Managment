"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, CheckCircle, XCircle, RotateCcw, Building2, RefreshCw, ArrowRightLeft, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import { QuotationsForm, seedQuoteItemPrices } from "@/components/shared/indent/QuotationsForm";
import { NumberAndDateField } from "@/components/shared/indent/NumberAndDateField";
import { NonGoodsTrackingPanel } from "./NonGoodsTrackingPanel";
import { PurchaseOrderApprovalsPanel } from "./PurchaseOrderApprovalsPanel";
import {
  EmergencyIndentBadge,
  EmergencyIndentReasonCard,
} from "@/components/shared/indent/EmergencyIndentBanner";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { useAuthStore } from "@/store/authStore";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  buildQuotationTermsSummary,
  computeQuotationTotals,
  formatQuotationTaxesText,
  indentItemsTotal,
  INDENT_REQUEST_TYPE_LABELS,
  type College,
  type IndentQuotationItemPrice,
  type IndentRequest,
} from "@/types";

type OverviewIndent = IndentRequest & { collegeId: string; collegeName: string; locationId: string; locationName: string };

const SCOPES = ["COLLEGE", "LOCATION", "ALL"] as const;
type ApprovalScope = (typeof SCOPES)[number];
const SCOPE_LABELS: Record<ApprovalScope, string> = {
  COLLEGE: "This College",
  LOCATION: "This Location",
  ALL: "All Locations",
};

export default function FinanceIndentApprovalsPage() {
  const selectedCollegeId = useAuthStore((s) => s.selectedCollegeId);
  const setSelectedCollegeId = useAuthStore((s) => s.setSelectedCollegeId);
  const [scope, setScope] = useState<ApprovalScope>("COLLEGE");
  const [requests, setRequests] = useState<OverviewIndent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [mode, setMode] = useState<"idle" | "approve" | "reject" | "return">("idle");
  const [remarks, setRemarks] = useState("");
  const [selectedQuoteByIndent, setSelectedQuoteByIndent] = useState<Record<string, string>>({});
  const [useNewQuote, setUseNewQuote] = useState(false);
  const [newVendorName, setNewVendorName] = useState("");
  const [newVendorAddress, setNewVendorAddress] = useState("");
  const [newQuotationNumber, setNewQuotationNumber] = useState("");
  const [newQuoteItemPrices, setNewQuoteItemPrices] = useState<IndentQuotationItemPrice[]>([]);
  const [newPrice, setNewPrice] = useState("");
  const [newDiscount, setNewDiscount] = useState("");
  const [newSgstPercent, setNewSgstPercent] = useState("");
  const [newCgstPercent, setNewCgstPercent] = useState("");
  const [newIgstPercent, setNewIgstPercent] = useState("");
  const [newFreight, setNewFreight] = useState("");
  const [newOtherCharges, setNewOtherCharges] = useState("");
  const [newDeliveryDate, setNewDeliveryDate] = useState("");
  const [newWarranty, setNewWarranty] = useState("");
  const [newPaymentTerms, setNewPaymentTerms] = useState("");
  const [newTransport, setNewTransport] = useState("");
  const [newTerms, setNewTerms] = useState("");

  // Actions mutate whichever college collegeFetch() currently targets
  // (selectedCollegeId), so only the "This College" scope is safe to act on
  // inline - an aggregated Location/All list must stay read-only to avoid
  // ever approving/rejecting an item against the wrong college.
  const actionable = scope === "COLLEGE";

  async function load() {
    setIsLoading(true);
    try {
      if (scope === "COLLEGE") {
        const d = await collegeFetch("/api/college/indent-requests?status=PENDING_FINANCE_REVIEW")
          .then((r) => r.json() as Promise<{ requests: OverviewIndent[] }>);
        setRequests(d.requests ?? []);
      } else {
        const params = new URLSearchParams({ status: "PENDING_FINANCE_REVIEW" });
        if (scope === "LOCATION") {
          if (!selectedCollegeId) { setRequests([]); return; }
          const colleges = await fetch("/api/admin/colleges").then((r) => r.json() as Promise<{ colleges: College[] }>).then((d) => d.colleges ?? []);
          const current = colleges.find((c) => c.id === selectedCollegeId);
          if (!current?.locationId) { setRequests([]); return; }
          params.set("locationId", current.locationId);
        }
        const d = await fetch(`/api/purchase/indents/overview?${params.toString()}`)
          .then((r) => r.json() as Promise<{ indents: OverviewIndent[] }>);
        setRequests(d.indents ?? []);
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to load incoming indents" });
    } finally {
      setIsLoading(false);
    }
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps -- load() intentionally re-reads current scope/selectedCollegeId; only they should re-trigger the fetch
  useEffect(() => { void load(); }, [scope, selectedCollegeId]);

  function switchToCollege(item: OverviewIndent) {
    setSelectedCollegeId(item.collegeId);
    setScope("COLLEGE");
    setExpandedId(item.id);
  }

  function resetAction() {
    setMode("idle");
    setRemarks("");
    setUseNewQuote(false);
    setNewVendorName("");
    setNewVendorAddress("");
    setNewQuotationNumber("");
    setNewQuoteItemPrices([]);
    setNewPrice("");
    setNewDiscount("");
    setNewSgstPercent("");
    setNewCgstPercent("");
    setNewIgstPercent("");
    setNewFreight("");
    setNewOtherCharges("");
    setNewDeliveryDate("");
    setNewWarranty("");
    setNewPaymentTerms("");
    setNewTransport("");
    setNewTerms("");
  }

  async function act(request: IndentRequest, action: "APPROVE" | "REJECT" | "RETURN") {
    if ((action === "REJECT" || action === "RETURN") && !remarks.trim()) {
      toast({ variant: "destructive", title: "Remarks are required" });
      return;
    }

    let extraPayload: Record<string, unknown> = {};
    if (action === "APPROVE" && request.requestType !== "NON_GOODS") {
      if (useNewQuote) {
        const totals = computeQuotationTotals({
          itemPrices: newQuoteItemPrices,
          discount: Number(newDiscount) || 0,
          sgstPercent: Number(newSgstPercent) || 0,
          cgstPercent: Number(newCgstPercent) || 0,
          igstPercent: Number(newIgstPercent) || 0,
          freight: Number(newFreight) || 0,
          otherCharges: Number(newOtherCharges) || 0,
          price: Number(newPrice) || 0,
        });
        const typedPrice = Number(newPrice) || 0;
        const priceNum = totals.total > 0 ? totals.total : typedPrice;
        const resolvedTaxes = formatQuotationTaxesText(totals);
        const termsSummary = buildQuotationTermsSummary({
          paymentTerms: newPaymentTerms,
          warranty: newWarranty,
          taxes: resolvedTaxes,
          transport: newTransport,
          otherTerms: newTerms,
        });
        if (!newVendorName.trim() || !termsSummary || !(priceNum > 0) || !newDeliveryDate) {
          toast({
            variant: "destructive",
            title: "Complete new quotation details",
            description: "Vendor name, itemized/total price > 0, expected delivery date, and terms/warranty details are required.",
          });
          return;
        }
        extraPayload = {
          newQuotation: {
            vendorName: newVendorName.trim(),
            ...(newVendorAddress.trim() ? { vendorAddress: newVendorAddress.trim() } : {}),
            ...(newQuotationNumber.trim() ? { quotationNumber: newQuotationNumber.trim() } : {}),
            ...(newQuoteItemPrices.length > 0 ? { itemPrices: newQuoteItemPrices } : {}),
            basicPrice: totals.basicPrice,
            discount: totals.discount,
            sgstPercent: totals.sgstPercent,
            cgstPercent: totals.cgstPercent,
            igstPercent: totals.igstPercent,
            freight: totals.freight,
            otherCharges: totals.otherCharges,
            price: priceNum,
            expectedDeliveryDate: newDeliveryDate,
            ...(newWarranty.trim() ? { warranty: newWarranty.trim() } : {}),
            ...(newPaymentTerms.trim() ? { paymentTerms: newPaymentTerms.trim() } : {}),
            ...(resolvedTaxes ? { taxes: resolvedTaxes } : {}),
            ...(newTransport.trim() ? { transport: newTransport.trim() } : {}),
            ...(newTerms.trim() ? { otherTerms: newTerms.trim() } : {}),
            termsAndConditions: termsSummary,
          },
        };
      } else {
        const chosenId = selectedQuoteByIndent[request.id] ?? request.selectedQuotationId;
        if (chosenId) extraPayload = { selectedQuotationId: chosenId };
      }
    }

    setActingId(request.id);
    try {
      const res = await collegeFetch(`/api/college/indent-requests/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, remarks: remarks.trim() || undefined, ...extraPayload }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({
        variant: "success",
        title:
          action === "APPROVE" ? "Indent approved & payment created"
          : action === "REJECT" ? "Indent rejected"
          : request.requestType === "NON_GOODS" ? "Indent returned to HOD"
          : "Indent returned to Purchase Department",
      });
      setExpandedId(null);
      resetAction();
      void load();
    } catch (err) {
      toast({ variant: "destructive", title: "Action failed", description: err instanceof Error ? err.message : undefined });
    } finally {
      setActingId(null);
    }
  }

  const refreshButton = (
    <div className="flex items-center justify-end gap-2">
      <Select value={scope} onValueChange={(v) => setScope(v as ApprovalScope)}>
        <SelectTrigger className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SCOPES.map((s) => (
            <SelectItem key={s} value={s}>{SCOPE_LABELS[s]}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="sm" onClick={() => void load()} loading={isLoading}>
        <RefreshCw className="h-3.5 w-3.5 mr-1" />
        Refresh
      </Button>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Indent Approvals"
        description={
          actionable
            ? "Review quotations sourced by Purchase Department and disburse approved indents"
            : "Read-only view across the selected scope - switch to a specific college to act on an indent"
        }
      />

      {/* Above the indent list, which has no length limit. */}
      <PurchaseOrderApprovalsPanel scope={scope} collegeId={selectedCollegeId} />

      <NonGoodsTrackingPanel collegeId={selectedCollegeId || undefined} />

      {isLoading ? (
        <div className="space-y-3">
          {refreshButton}
          {[1, 2].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : requests.length === 0 ? (
        <div className="space-y-3">
          {refreshButton}
          <EmptyState
            title="No indents awaiting Finance"
            description="Indents forwarded by the Purchase Department with vendor quotations appear here."
            icon={<Building2 className="h-8 w-8" />}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {refreshButton}
          {requests.map((item) => {
            const isExpanded = expandedId === item.id;
            const isActingThis = actingId === item.id;

            return (
              <Card key={item.id} className={item.isEmergency ? "border-red-300 bg-red-50/20" : undefined}>
                <CardHeader
                  className="pb-3 cursor-pointer"
                  onClick={() => {
                    resetAction();
                    setExpandedId(isExpanded ? null : item.id);
                  }}
                >
                  {item.isEmergency && (
                    <div className="mb-1.5">
                      <EmergencyIndentBadge isEmergency />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="font-semibold text-sm">{item.department}</span>
                        {(() => {
                          const sq = (item.quotations ?? []).find((q) => q.id === (selectedQuoteByIndent[item.id] ?? item.selectedQuotationId));
                          if (item.requestType !== "NON_GOODS" && sq) {
                            return <Badge variant="secondary" className="text-xs">Quote {formatCurrency(sq.price)}</Badge>;
                          }
                          return <Badge variant="secondary" className="text-xs">{formatCurrency(indentItemsTotal(item.items))}</Badge>;
                        })()}
                        {item.requestType && (
                          <Badge variant="outline" className="text-xs">{INDENT_REQUEST_TYPE_LABELS[item.requestType]}</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{item.title}{!actionable ? ` · ${item.collegeName}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="outline" className="text-xs bg-blue-100 text-blue-800 border-blue-200">
                        Pending Finance
                      </Badge>
                      {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                    </div>
                  </div>
                </CardHeader>

                {isExpanded && (
                  <CardContent className="pt-0 space-y-4">
                    <EmergencyIndentReasonCard request={item} />
                    <p className="text-xs text-muted-foreground">
                      {item.requestType === "NON_GOODS"
                        ? `Raised by ${item.hodName} and verified by Principal / VP on ${formatDate(item.updatedAt)}`
                        : `Raised by ${item.hodName}, forwarded by Purchase Department on ${formatDate(item.updatedAt)}`}
                    </p>
                    <IndentItemsTable items={item.items} readOnly />
                    {item.requestType !== "NON_GOODS" && (
                      <div className="space-y-3">
                        <QuotationsForm
                          quotations={item.quotations}
                          indentItems={item.items}
                          selectedQuotationId={
                            useNewQuote
                              ? undefined
                              : (selectedQuoteByIndent[item.id] ?? item.selectedQuotationId)
                          }
                          onSelectedChange={(qid) => {
                            setUseNewQuote(false);
                            setSelectedQuoteByIndent((prev) => ({ ...prev, [item.id]: qid }));
                          }}
                          readOnly
                          allowSelectWhenReadOnly={actionable}
                        />

                        {actionable && mode === "idle" && (
                          <div className="space-y-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={useNewQuote ? "default" : "outline"}
                              onClick={() => {
                                setUseNewQuote((v) => {
                                  const next = !v;
                                  if (next) {
                                    const seeded = seedQuoteItemPrices(item.items);
                                    setNewQuoteItemPrices(seeded);
                                    setNewPrice("0");
                                  }
                                  return next;
                                });
                              }}
                            >
                              <Plus className="h-3.5 w-3.5 mr-1" />
                              {useNewQuote ? "Cancel New Quotation" : "Or Enter New Quotation Details"}
                            </Button>

                            {useNewQuote && (
                              <div className="rounded-md border border-blue-200 bg-blue-50/40 p-3 space-y-3">
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                  <div className="space-y-1">
                                    <Label className="text-xs">Vendor Name <span className="text-destructive">*</span></Label>
                                    <Input
                                      value={newVendorName}
                                      onChange={(e) => setNewVendorName(e.target.value)}
                                      placeholder="Vendor / supplier name"
                                      disabled={isActingThis}
                                      className="bg-background"
                                    />
                                  </div>
                                  <NumberAndDateField
                                    label="Quotation No. with Date"
                                    value={newQuotationNumber}
                                    onChange={setNewQuotationNumber}
                                    placeholder="e.g. QUT-22"
                                    disabled={isActingThis}
                                  />
                                  <div className="space-y-1">
                                    <Label className="text-xs">Expected Delivery Date <span className="text-destructive">*</span></Label>
                                    <Input
                                      type="date"
                                      value={newDeliveryDate}
                                      onChange={(e) => setNewDeliveryDate(e.target.value)}
                                      disabled={isActingThis}
                                      className="bg-background"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">Total Price (INR) <span className="text-destructive">*</span></Label>
                                    <Input
                                      type="number"
                                      min="1"
                                      step="0.01"
                                      value={newPrice === "0" ? "" : newPrice}
                                      onChange={(e) => setNewPrice(e.target.value)}
                                      placeholder="Total price"
                                      disabled={isActingThis}
                                      className="bg-background font-semibold"
                                    />
                                  </div>
                                  <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                                    <Label className="text-xs">Vendor Address</Label>
                                    <Input
                                      value={newVendorAddress}
                                      onChange={(e) => setNewVendorAddress(e.target.value)}
                                      placeholder="Vendor / supplier full address"
                                      disabled={isActingThis}
                                      className="bg-background"
                                    />
                                  </div>
                                </div>

                                {newQuoteItemPrices.length > 0 && (
                                  <div className="overflow-x-auto rounded-md border bg-background">
                                    <table className="w-full text-xs">
                                      <thead className="bg-muted/50 border-b text-left">
                                        <tr>
                                          <th className="p-2">Item</th>
                                          <th className="p-2 w-16 text-right">Qty</th>
                                          <th className="p-2 w-28 text-right">Est. Rate</th>
                                          <th className="p-2 w-36">Quoted Unit Rate (₹) *</th>
                                          <th className="p-2 w-28 text-right">Line Total</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y">
                                        {newQuoteItemPrices.map((it, idx) => (
                                          <tr key={it.itemId || idx}>
                                            <td className="p-2 font-medium">{it.description}</td>
                                            <td className="p-2 text-right">{it.quantity}</td>
                                            <td className="p-2 text-right text-muted-foreground">
                                              {formatCurrency(item.items[idx]?.estimatedUnitPrice ?? 0)}
                                            </td>
                                            <td className="p-1.5">
                                              <Input
                                                type="number"
                                                min="0"
                                                step="0.01"
                                                placeholder="0"
                                                className="h-8 text-xs"
                                                value={it.unitRate === 0 ? "" : it.unitRate}
                                                disabled={isActingThis}
                                                onChange={(e) => {
                                                  const rate = Math.max(0, Number(e.target.value) || 0);
                                                  const next = newQuoteItemPrices.map((row, rIdx) =>
                                                    rIdx === idx
                                                      ? { ...row, unitRate: rate, total: Math.round(row.quantity * rate * 100) / 100 }
                                                      : row
                                                  );
                                                  setNewQuoteItemPrices(next);
                                                  const totals = computeQuotationTotals({
                                                    itemPrices: next,
                                                    discount: Number(newDiscount) || 0,
                                                    sgstPercent: Number(newSgstPercent) || 0,
                                                    cgstPercent: Number(newCgstPercent) || 0,
                                                    igstPercent: Number(newIgstPercent) || 0,
                                                    freight: Number(newFreight) || 0,
                                                    otherCharges: Number(newOtherCharges) || 0,
                                                  });
                                                  setNewPrice(String(totals.total));
                                                }}
                                              />
                                            </td>
                                            <td className="p-2 text-right font-semibold">{formatCurrency(it.total)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}

                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 rounded-md border bg-background p-2.5">
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">Discount (₹)</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newDiscount}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewDiscount(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(v) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">SGST %</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newSgstPercent}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewSgstPercent(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(v) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">CGST %</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newCgstPercent}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewCgstPercent(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(v) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">IGST %</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newIgstPercent}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewIgstPercent(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(v) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">Freight (₹)</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newFreight}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewFreight(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(v) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">Other Charges (₹)</Label>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      placeholder="0"
                                      value={newOtherCharges}
                                      disabled={isActingThis}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setNewOtherCharges(v);
                                        const totals = computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(v) || 0,
                                          price: Number(newPrice) || 0,
                                        });
                                        if (totals.total > 0) setNewPrice(String(totals.total));
                                      }}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                  <div className="space-y-1">
                                    <Label className="text-xs">Warranty</Label>
                                    <Input
                                      value={newWarranty}
                                      onChange={(e) => setNewWarranty(e.target.value)}
                                      placeholder="e.g. 1 Year Onsite Warranty"
                                      disabled={isActingThis}
                                      className="bg-background h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">Payment Terms</Label>
                                    <Input
                                      value={newPaymentTerms}
                                      onChange={(e) => setNewPaymentTerms(e.target.value)}
                                      placeholder="e.g. Net 30 / On delivery"
                                      disabled={isActingThis}
                                      className="bg-background h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">Taxes (Total Tax)</Label>
                                    <div className="h-8 flex items-center rounded-md border bg-muted/40 px-2 text-xs font-medium">
                                      {formatQuotationTaxesText(
                                        computeQuotationTotals({
                                          itemPrices: newQuoteItemPrices,
                                          discount: Number(newDiscount) || 0,
                                          sgstPercent: Number(newSgstPercent) || 0,
                                          cgstPercent: Number(newCgstPercent) || 0,
                                          igstPercent: Number(newIgstPercent) || 0,
                                          freight: Number(newFreight) || 0,
                                          otherCharges: Number(newOtherCharges) || 0,
                                          price: Number(newPrice) || 0,
                                        })
                                      )}
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">Transport</Label>
                                    <Input
                                      value={newTransport}
                                      onChange={(e) => setNewTransport(e.target.value)}
                                      placeholder="e.g. Door delivery"
                                      disabled={isActingThis}
                                      className="bg-background h-8 text-xs"
                                    />
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs">Terms &amp; Conditions <span className="text-destructive">*</span></Label>
                                  <Textarea
                                    value={newTerms}
                                    onChange={(e) => setNewTerms(e.target.value)}
                                    placeholder="Additional payment terms, warranty, delivery notes..."
                                    rows={2}
                                    disabled={isActingThis}
                                    className="bg-background text-sm"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {!actionable && (
                      <div className="pt-2 border-t">
                        <Button size="sm" variant="outline" onClick={() => switchToCollege(item)}>
                          <ArrowRightLeft className="h-3.5 w-3.5 mr-1" />
                          Switch to {item.collegeName} to act
                        </Button>
                      </div>
                    )}

                    {actionable && mode === "idle" && (
                      <div className="flex flex-wrap gap-2 pt-2 border-t">
                        <Button
                          size="sm"
                          className="bg-green-600 hover:bg-green-700 text-white"
                          disabled={actingId !== null}
                          loading={isActingThis}
                          onClick={() => void act(item, "APPROVE")}
                        >
                          <CheckCircle className="h-3.5 w-3.5 mr-1" />
                          Approve & Disburse
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-orange-300 text-orange-700 hover:bg-orange-50"
                          disabled={actingId !== null}
                          onClick={() => setMode("return")}
                        >
                          <RotateCcw className="h-3.5 w-3.5 mr-1" />
                          {item.requestType === "NON_GOODS" ? "Return to Principal / VP" : "Return to Purchase Dept"}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={actingId !== null}
                          onClick={() => setMode("reject")}
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1" />
                          Reject
                        </Button>
                      </div>
                    )}

                    {(mode === "reject" || mode === "return") && (
                      <div className={`space-y-2 rounded-md border p-3 pt-2 border-t ${mode === "reject" ? "border-red-300/60 bg-red-50" : "border-orange-300/60 bg-orange-50"}`}>
                        <Label className="text-sm font-medium">Remarks</Label>
                        <Textarea
                          value={remarks}
                          onChange={(e) => setRemarks(e.target.value)}
                          placeholder="What needs to change, or why is this rejected?"
                          rows={2}
                          disabled={isActingThis}
                          className="resize-none text-sm bg-background"
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            className={mode === "reject" ? "bg-red-600 hover:bg-red-700 text-white" : "bg-orange-600 hover:bg-orange-700 text-white"}
                            loading={isActingThis}
                            onClick={() => void act(item, mode === "reject" ? "REJECT" : "RETURN")}
                          >
                            Confirm {mode === "reject" ? "Reject" : "Return"}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={resetAction} disabled={isActingThis}>Cancel</Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
