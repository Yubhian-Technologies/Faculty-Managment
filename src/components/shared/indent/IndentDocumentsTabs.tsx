"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ClipboardList,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Truck,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { IndentOrderTimeline } from "@/components/shared/indent/IndentOrderTimeline";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import { QuotationsForm } from "@/components/shared/indent/QuotationsForm";
import { PurchaseOrderDetailsCard } from "@/components/shared/indent/PurchaseOrderDetailsCard";
import { GatePassDetailsCard } from "@/components/shared/indent/GatePassDetailsCard";
import { GrnDetailsCard } from "@/components/shared/indent/GrnDetailsCard";
import { cn, formatCurrency } from "@/lib/utils";
import { indentItemsTotal, type IndentRequest } from "@/types";

export type IndentDocTabKey =
  | "timeline"
  | "items"
  | "quotations"
  | "po"
  | "dispatch"
  | "grn";

const PO_VISIBLE_STATUSES = new Set([
  "PO_APPROVED",
  "GOODS_PURCHASED",
  "GATE_PASS_ISSUED",
  "GOODS_RECEIVED",
  "GOODS_INSTALLED",
  "DEMO_COMPLETED",
  "NOT_SATISFIED",
  "AWAITING_GRN",
  "GRN_PENDING_PRINCIPAL",
  "COMPLETED",
]);

const POST_FINANCE_QUOTE_STATUSES = new Set([
  "APPROVED",
  "PO_PENDING_FINANCE",
  "PO_RETURNED_TO_PURCHASE",
  "PO_APPROVED",
  "GOODS_PURCHASED",
  "GATE_PASS_ISSUED",
  "GOODS_RECEIVED",
  "GOODS_INSTALLED",
  "DEMO_COMPLETED",
  "NOT_SATISFIED",
  "AWAITING_GRN",
  "GRN_PENDING_PRINCIPAL",
  "COMPLETED",
]);

interface IndentDocumentsTabsProps {
  request: IndentRequest;
  viewerRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "PURCHASE_DEPT" | "MANAGEMENT";
  onHodEditResubmit?: () => void;
  hideQuotations?: boolean;
  hideGrn?: boolean;
  hideItems?: boolean;
  canPrintGrn?: boolean;
  defaultTab?: IndentDocTabKey;
}

export function IndentDocumentsTabs({
  request,
  viewerRole,
  onHodEditResubmit,
  hideQuotations = false,
  hideGrn = false,
  hideItems = false,
  canPrintGrn = false,
  defaultTab,
}: IndentDocumentsTabsProps) {
  const isGoods = request.requestType !== "NON_GOODS";
  const isHodOrPrincipal =
    viewerRole === "HOD" ||
    viewerRole === "PRINCIPAL" ||
    viewerRole === "VICE_PRINCIPAL" ||
    viewerRole === "MANAGEMENT";
  const quotations = request.quotations ?? [];
  const selectedQuote = quotations.find((q) => q.id === request.selectedQuotationId);
  const hasFinanceSelected = !!selectedQuote && POST_FINANCE_QUOTE_STATUSES.has(request.status);
  const visibleQuotations = isHodOrPrincipal
    ? hasFinanceSelected
      ? [selectedQuote]
      : []
    : quotations;

  const canShowPo =
    !!request.purchaseOrder &&
    (viewerRole === "PURCHASE_DEPT"
      ? request.status !== "APPROVED" &&
        request.status !== "PO_RETURNED_TO_PURCHASE" &&
        !(request.status === "GOODS_PURCHASED" && !request.poApprovedAt)
      : !!request.poApprovedAt || PO_VISIBLE_STATUSES.has(request.status));

  const canShowQuotations = !hideQuotations && isGoods && visibleQuotations.length > 0;
  const canShowDispatch = !!request.gatePassNumber || !!request.receiptUrl;
  const canShowGrn =
    !hideGrn &&
    (!!request.grnDetails || !!request.grnNumber) &&
    (viewerRole === "PURCHASE_DEPT"
      ? request.status === "COMPLETED" || !!request.grnAcceptedAt
      : true);

  const tabs: Array<{
    key: IndentDocTabKey;
    label: string;
    badge?: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    ...(!hideItems
      ? [{
          key: "items" as const,
          label: "Items",
          badge: String(request.items?.length ?? 0),
          icon: ClipboardList,
        }]
      : []),
    ...(canShowQuotations
      ? [{
          key: "quotations" as const,
          label: isHodOrPrincipal ? "Selected Quotation" : "Quotations",
          badge: isHodOrPrincipal ? undefined : String(visibleQuotations.length),
          icon: FileSpreadsheet,
        }]
      : []),
    ...(canShowPo
      ? [{
          key: "po" as const,
          label: "Purchase Order",
          badge: request.poApprovedAt ? "Approved" : "Pending",
          icon: FileText,
        }]
      : []),
    ...(canShowDispatch
      ? [{
          key: "dispatch" as const,
          label: "Gate Pass & Receipt",
          badge: request.gatePassNumber ? `#${request.gatePassNumber}` : "Receipt",
          icon: Truck,
        }]
      : []),
    ...(canShowGrn
      ? [{
          key: "grn" as const,
          label: "GRN",
          badge: request.grnDetails?.grnNo
            ? `#${request.grnDetails.grnNo}`
            : request.grnNumber
              ? `#${request.grnNumber}`
              : undefined,
          icon: FileCheck2,
        }]
      : []),
    ...(viewerRole !== "PURCHASE_DEPT"
      ? [{ key: "timeline" as const, label: "Order Tracking", icon: GitBranch }]
      : []),
  ];

  const [selectedTab, setSelectedTab] = useState<IndentDocTabKey>(
    defaultTab ?? tabs[0]?.key ?? "items"
  );
  const activeTab = tabs.some((t) => t.key === selectedTab)
    ? selectedTab
    : (tabs[0]?.key ?? "items");

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<IndentDocTabKey, HTMLButtonElement | null>>>({});
  const hasPositionedRef = useRef(false);

  const syncIndicator = useCallback((animate: boolean) => {
    const btn = tabButtonRefs.current[activeTab];
    const indicator = indicatorRef.current;
    if (!btn || !indicator) return;
    if (!animate) {
      indicator.style.transition = "none";
    } else {
      indicator.style.transition =
        "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), width 280ms cubic-bezier(0.22, 1, 0.36, 1), height 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease";
    }
    indicator.style.width = `${btn.offsetWidth}px`;
    indicator.style.height = `${btn.offsetHeight}px`;
    indicator.style.transform = `translate3d(${btn.offsetLeft}px, ${btn.offsetTop}px, 0)`;
    indicator.style.opacity = "1";
    if (!animate) {
      // Force layout before re-enabling transitions for future clicks.
      void indicator.offsetWidth;
    }
  }, [activeTab]);

  useEffect(() => {
    syncIndicator(hasPositionedRef.current);
    hasPositionedRef.current = true;
    const container = tabListRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncIndicator(false));
    observer.observe(container);
    return () => observer.disconnect();
  }, [syncIndicator, tabs.length]);

  const requestedTotal = indentItemsTotal(request.items);

  return (
    <div className="space-y-4">
      {/* Compact quick-jump summary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => !hideItems && setSelectedTab("items")}
          className={cn(
            "text-left rounded-lg border bg-card p-3 transition-colors",
            !hideItems && "hover:border-primary/40",
            activeTab === "items" && "border-primary bg-primary/5"
          )}
        >
          <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
            Requested Est.
          </p>
          <p className="text-sm font-bold mt-0.5">{formatCurrency(requestedTotal)}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {request.items?.length ?? 0} item(s)
          </p>
        </button>

        <button
          type="button"
          disabled={!canShowQuotations}
          onClick={() => canShowQuotations && setSelectedTab("quotations")}
          className={cn(
            "text-left rounded-lg border bg-card p-3 transition-colors disabled:opacity-70 disabled:cursor-default",
            canShowQuotations && "hover:border-primary/40",
            activeTab === "quotations" && "border-primary bg-primary/5"
          )}
        >
          <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
            {isGoods ? "Selected Quotation" : "Request Mode"}
          </p>
          <p className="text-sm font-bold mt-0.5 text-emerald-700">
            {isHodOrPrincipal
              ? hasFinanceSelected
                ? formatCurrency(selectedQuote.price)
                : isGoods
                  ? "Pending Finance"
                  : "Non-Goods"
              : selectedQuote
                ? formatCurrency(selectedQuote.price)
                : isGoods
                  ? quotations.length > 0
                    ? `${quotations.length} received`
                    : "Not added"
                  : "Non-Goods"}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
            {isHodOrPrincipal
              ? hasFinanceSelected
                ? selectedQuote.vendorName
                : isGoods
                  ? "Awaiting selection"
                  : "Direct Finance"
              : selectedQuote
                ? selectedQuote.vendorName
                : isGoods
                  ? "Vendor quotes"
                  : "Direct Finance"}
          </p>
        </button>

        <button
          type="button"
          disabled={!canShowPo}
          onClick={() => canShowPo && setSelectedTab("po")}
          className={cn(
            "text-left rounded-lg border bg-card p-3 transition-colors disabled:opacity-70 disabled:cursor-default",
            canShowPo && "hover:border-primary/40",
            activeTab === "po" && "border-primary bg-primary/5"
          )}
        >
          <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
            Purchase Order
          </p>
          <p className="text-sm font-bold mt-0.5 text-sky-700">
            {canShowPo && request.purchaseOrder
              ? formatCurrency(request.purchaseOrder.netWorth)
              : "Not issued"}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
            {canShowPo && request.purchaseOrder?.pqNoWithDate
              ? request.purchaseOrder.pqNoWithDate
              : isGoods
                ? "After quote approval"
                : "N/A for Non-Goods"}
          </p>
        </button>

        <button
          type="button"
          disabled={!canShowGrn && !canShowDispatch}
          onClick={() =>
            canShowGrn ? setSelectedTab("grn") : canShowDispatch && setSelectedTab("dispatch")
          }
          className={cn(
            "text-left rounded-lg border bg-card p-3 transition-colors disabled:opacity-70 disabled:cursor-default",
            (canShowGrn || canShowDispatch) && "hover:border-primary/40",
            (activeTab === "grn" || activeTab === "dispatch") && "border-primary bg-primary/5"
          )}
        >
          <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
            GRN &amp; Completion
          </p>
          <p className="text-sm font-bold mt-0.5 text-emerald-700">
            {canShowGrn
              ? request.grnDetails
                ? formatCurrency(request.grnDetails.grandTotal)
                : `GRN #${request.grnNumber}`
              : request.gatePassNumber
                ? `GP #${request.gatePassNumber}`
                : "Pending"}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
            {canShowGrn
              ? request.grnAcceptedAt
                ? `Accepted · #${request.grnDetails?.grnNo ?? request.grnNumber}`
                : "Pending Principal"
              : request.gatePassNumber
                ? "Dispatched to Dept"
                : "Awaiting completion"}
          </p>
        </button>
      </div>

      {/* Delivery & completion badges for Purchase Dept (instead of full timeline) */}
      {viewerRole === "PURCHASE_DEPT" && !!request.gatePassNumber && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2.5">
          <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mr-1">
            Delivery Status:
          </span>
          <Badge
            variant="outline"
            className={
              request.receivedAt
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "text-muted-foreground"
            }
          >
            {request.receivedAt ? "✓ Received" : "Pending: Received"}
          </Badge>
          <Badge
            variant="outline"
            className={
              request.installedAt
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "text-muted-foreground"
            }
          >
            {request.installedAt ? "✓ Installed" : "Pending: Installed"}
          </Badge>
          <Badge
            variant="outline"
            className={
              request.demonstratedAt
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "text-muted-foreground"
            }
          >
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
          <Badge
            variant="outline"
            className={
              request.status === "COMPLETED"
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "text-muted-foreground"
            }
          >
            {request.status === "COMPLETED"
              ? `✓ Completed (GRN #${request.grnNumber ?? ""})`
              : request.grnNumber
                ? `Pending: Principal GRN Acceptance (#${request.grnNumber})`
                : "Pending: GRN"}
          </Badge>
        </div>
      )}

      {/* Sliding segmented toggle bar */}
      <div
        ref={tabListRef}
        role="tablist"
        aria-label="Indent document sections"
        className="relative flex items-center gap-1.5 overflow-x-auto rounded-xl border bg-muted/70 p-1.5"
      >
        <span
          ref={indicatorRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-[1] rounded-lg bg-primary shadow-sm opacity-0"
        />
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              ref={(el) => {
                tabButtonRefs.current[tab.key] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setSelectedTab(tab.key);
                tabButtonRefs.current[tab.key]?.scrollIntoView({
                  behavior: "smooth",
                  inline: "nearest",
                  block: "nearest",
                });
              }}
              className={cn(
                "relative z-[2] flex-1 inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors duration-200 cursor-pointer",
                isActive
                  ? "border-transparent bg-transparent text-primary-foreground"
                  : "border-border/60 bg-transparent text-foreground hover:border-primary/40 hover:bg-background/60"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
              {tab.badge && (
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px] px-1.5 py-0 h-4 font-medium shrink-0 transition-colors duration-200",
                    isActive
                      ? "bg-primary-foreground/20 text-primary-foreground border-transparent"
                      : "bg-background/80 text-foreground/80 border-border/70"
                  )}
                >
                  {tab.badge}
                </Badge>
              )}
            </button>
          );
        })}
      </div>

      {/* Focused single-document tab view */}
      <div
        key={activeTab}
        className="animate-in fade-in-0 slide-in-from-bottom-1 duration-200"
      >
        {activeTab === "timeline" && viewerRole !== "PURCHASE_DEPT" && (
          <IndentOrderTimeline
            request={request}
            viewerRole={viewerRole}
            onHodEditResubmit={onHodEditResubmit}
          />
        )}

        {activeTab === "items" && !hideItems && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between gap-2">
                <span>Requested Items</span>
                <span className="text-sm font-semibold text-muted-foreground">
                  Total Est. {formatCurrency(requestedTotal)}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <IndentItemsTable items={request.items} readOnly />
            </CardContent>
          </Card>
        )}

        {activeTab === "quotations" && canShowQuotations && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {isHodOrPrincipal
                  ? "Selected Quotation"
                  : `Vendor Quotations (${visibleQuotations.length})`}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <QuotationsForm
                quotations={visibleQuotations}
                indentItems={request.items}
                selectedQuotationId={request.selectedQuotationId}
                readOnly
              />
            </CardContent>
          </Card>
        )}

        {activeTab === "po" && canShowPo && (
          <PurchaseOrderDetailsCard request={request} />
        )}

        {activeTab === "dispatch" && canShowDispatch && (
          <GatePassDetailsCard request={request} />
        )}

        {activeTab === "grn" && canShowGrn && (
          <GrnDetailsCard request={request} canPrint={canPrintGrn} />
        )}
      </div>
    </div>
  );
}
