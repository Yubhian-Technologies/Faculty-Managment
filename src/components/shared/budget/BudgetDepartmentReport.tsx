"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Building2, CheckCircle2, Clock, Eye, FileText, History, RotateCcw, Search } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetOrderTimeline } from "@/components/shared/budget/BudgetTimelineDialog";
import { cn, formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  budgetRequestTotal,
  NON_RECURRING_CATEGORIES,
  RECURRING_CATEGORIES,
  type BudgetRequest,
  type BudgetRequestStatus,
} from "@/types";

type ViewerRole = "FINANCE" | "PRINCIPAL";

const FINANCE_STAGE_STATUSES = new Set<BudgetRequestStatus>([
  "L1_FROZEN",
  "FINANCE_APPROVED",
  "FINANCE_REJECTED",
]);

const REJECTED_STATUSES = new Set<BudgetRequestStatus>([
  "PRINCIPAL_REJECTED",
  "FINANCE_REJECTED",
  "MANAGEMENT_REJECTED",
]);

const STATUS_SORT_ORDER: Record<BudgetRequestStatus, number> = {
  L1_FROZEN: 1,
  PENDING_PRINCIPAL_VERIFICATION: 2,
  RETURNED_TO_HOD: 3,
  PRINCIPAL_ACCEPTED: 4,
  PENDING_MANAGEMENT_APPROVAL: 5,
  RETURNED_TO_PRINCIPAL: 6,
  FINANCE_APPROVED: 7,
  PENDING_SUBMISSION: 8,
  FINANCE_REJECTED: 9,
  PRINCIPAL_REJECTED: 10,
  MANAGEMENT_REJECTED: 11,
};

const FINANCE_FILTERS = ["ACTIVE", "L1_FROZEN", "FINANCE_APPROVED", "FINANCE_REJECTED", "ALL"] as const;
const PRINCIPAL_FILTERS = ["ACTIVE", "FINANCE_APPROVED", "ALL"] as const;
type ReportFilter = (typeof FINANCE_FILTERS)[number];

const FINANCE_FILTER_LABELS: Record<ReportFilter, string> = {
  ACTIVE: "Pending & Approved (No Rejected)",
  L1_FROZEN: "Awaiting Finance Review",
  FINANCE_APPROVED: "Approved by Finance Only",
  FINANCE_REJECTED: "Rejected by Finance",
  ALL: "All Finance Requests",
};

const PRINCIPAL_FILTER_LABELS: Record<(typeof PRINCIPAL_FILTERS)[number], string> = {
  ACTIVE: "Active & Approved (Exclude Rejected)",
  FINANCE_APPROVED: "Approved by Finance Only",
  ALL: "All Statuses",
};

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

function matchesFilter(status: BudgetRequestStatus, filter: ReportFilter, viewerRole: ViewerRole): boolean {
  if (viewerRole === "FINANCE" && !FINANCE_STAGE_STATUSES.has(status)) return false;
  if (filter === "ACTIVE") return !REJECTED_STATUSES.has(status);
  if (filter === "L1_FROZEN") return status === "L1_FROZEN";
  if (filter === "FINANCE_APPROVED") return status === "FINANCE_APPROVED";
  if (filter === "FINANCE_REJECTED") return status === "FINANCE_REJECTED";
  return true;
}

function RequestCard({ request }: { request: BudgetRequest }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"details" | "history">("details");
  const amount = budgetRequestTotal(request);
  const isRejected = REJECTED_STATUSES.has(request.status);

  function openDialog(initialTab: "details" | "history" = "details") {
    setTab(initialTab);
    setOpen(true);
  }

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => openDialog("details")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDialog("details");
          }
        }}
        className={cn(
          "rounded-lg border transition-colors cursor-pointer hover:border-muted-foreground/30",
          request.status === "L1_FROZEN" && "border-blue-200 bg-blue-50/20",
          request.status === "FINANCE_APPROVED" && "border-emerald-200/80 bg-emerald-50/10",
          isRejected && "border-red-200/80 bg-red-50/10"
        )}
      >
        <div className="w-full flex flex-wrap items-center justify-between gap-3 p-3 text-left">
          <div className="flex-1 min-w-[200px] space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-sm">{request.title}</span>
              {request.isEmergency && (
                <Badge variant="destructive" className="text-[10px] gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Emergency
                </Badge>
              )}
              <StatusBadge status={request.status} />
            </div>
            <p className="text-xs text-muted-foreground">
              AY {request.academicYear} · Requested by {request.hodName} · Submitted {formatDate(request.createdAt)}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className={cn(
                "text-sm font-semibold",
                isRejected && "text-muted-foreground line-through"
              )}
            >
              {formatCurrency(amount)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                openDialog("details");
              }}
            >
              <Eye className="h-3.5 w-3.5 mr-1.5" />
              Details
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl max-h-[88vh] overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle>{request.title}</DialogTitle>
                  {request.isEmergency && (
                    <Badge variant="destructive" className="text-xs gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      Emergency
                    </Badge>
                  )}
                  <StatusBadge status={request.status} />
                </div>
                <DialogDescription>
                  {request.department} · AY {request.academicYear} · Requested by {request.hodName} · {formatCurrency(amount)}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="inline-flex items-center gap-1 rounded-xl border bg-muted/50 p-1 w-fit">
            <Button
              type="button"
              size="sm"
              variant={tab === "details" ? "default" : "ghost"}
              onClick={() => setTab("details")}
              className="gap-1.5 transition-all duration-200"
            >
              <FileText className="h-3.5 w-3.5" />
              Item Details
            </Button>
            <Button
              type="button"
              size="sm"
              variant={tab === "history" ? "default" : "ghost"}
              onClick={() => setTab("history")}
              className="gap-1.5 transition-all duration-200"
            >
              <History className="h-3.5 w-3.5" />
              History
            </Button>
          </div>

          {tab === "details" ? (
            <div key="details" className="space-y-4 animate-in fade-in-0 duration-150">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border bg-muted/20 p-3 text-sm">
                <div>
                  <Label className="text-xs text-muted-foreground font-normal">Department</Label>
                  <p className="font-medium">{request.department}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground font-normal">Academic Year</Label>
                  <p className="font-medium">{request.academicYear}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground font-normal">Requested Date</Label>
                  <p className="font-medium">
                    {request.requestDate ? formatDateTime(new Date(request.requestDate)) : formatDate(request.createdAt)}
                  </p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground font-normal">Total Amount</Label>
                  <p className="font-semibold">{formatCurrency(amount)}</p>
                </div>
              </div>

              {request.isEmergency && request.emergencyReason && (
                <div className="rounded-md border border-red-200 bg-red-50/50 p-3 text-xs">
                  <span className="font-semibold text-red-900">Emergency Reason: </span>
                  <span className="text-red-800">{request.emergencyReason}</span>
                </div>
              )}

              <BudgetCategorySection
                label="Non Recurring"
                categories={NON_RECURRING_CATEGORIES}
                groups={request.nonRecurring}
                readOnly
              />
              <BudgetCategorySection
                label="Recurring"
                categories={RECURRING_CATEGORIES}
                groups={request.recurring}
                readOnly
              />
              <BudgetTotalsSummary nonRecurring={request.nonRecurring} recurring={request.recurring} />
            </div>
          ) : (
            <div key="history" className="animate-in fade-in-0 duration-150">
              <BudgetOrderTimeline request={request} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

interface BudgetDepartmentReportProps {
  requests: BudgetRequest[];
  isLoading: boolean;
  viewerRole?: ViewerRole;
}

export function BudgetDepartmentReport({
  requests,
  isLoading,
  viewerRole = "PRINCIPAL",
}: BudgetDepartmentReportProps) {
  const [filter, setFilter] = useState<ReportFilter>("ACTIVE");
  const [yearFilter, setYearFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");

  // Scope requests first by role (Finance never sees pre-Finance or Principal-rejected items)
  const roleScopedRequests = useMemo(() => {
    if (viewerRole === "FINANCE") {
      return requests.filter((r) => FINANCE_STAGE_STATUSES.has(r.status));
    }
    return requests;
  }, [requests, viewerRole]);

  const years = useMemo(
    () =>
      Array.from(new Set(roleScopedRequests.map((r) => r.academicYear).filter(Boolean)))
        .sort()
        .reverse(),
    [roleScopedRequests]
  );

  const summary = useMemo(() => {
    const approved = roleScopedRequests.filter((r) => r.status === "FINANCE_APPROVED");
    const pending = roleScopedRequests.filter((r) =>
      viewerRole === "FINANCE"
        ? r.status === "L1_FROZEN"
        : !REJECTED_STATUSES.has(r.status) && r.status !== "FINANCE_APPROVED"
    );
    const rejected = roleScopedRequests.filter((r) => REJECTED_STATUSES.has(r.status));

    return {
      approvedCount: approved.length,
      approvedTotal: approved.reduce((s, r) => s + budgetRequestTotal(r), 0),
      pendingCount: pending.length,
      pendingTotal: pending.reduce((s, r) => s + budgetRequestTotal(r), 0),
      rejectedCount: rejected.length,
    };
  }, [roleScopedRequests, viewerRole]);

  const departments = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = roleScopedRequests.filter((r) => {
      if (!matchesFilter(r.status, filter, viewerRole)) return false;
      if (yearFilter !== "ALL" && r.academicYear !== yearFilter) return false;
      if (q) {
        const hay = `${r.department} ${r.title} ${r.hodName} ${r.academicYear}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const byDept = new Map<string, BudgetRequest[]>();
    for (const req of filtered) {
      const list = byDept.get(req.department) ?? [];
      list.push(req);
      byDept.set(req.department, list);
    }

    return Array.from(byDept.entries())
      .map(([department, reqs]) => {
        const sorted = [...reqs].sort((a, b) => {
          const orderDiff = (STATUS_SORT_ORDER[a.status] ?? 99) - (STATUS_SORT_ORDER[b.status] ?? 99);
          if (orderDiff !== 0) return orderDiff;
          return toMillis(b.createdAt) - toMillis(a.createdAt);
        });
        const approvedTotal = sorted
          .filter((r) => r.status === "FINANCE_APPROVED")
          .reduce((sum, r) => sum + budgetRequestTotal(r), 0);
        const pendingTotal = sorted
          .filter((r) => !REJECTED_STATUSES.has(r.status) && r.status !== "FINANCE_APPROVED")
          .reduce((sum, r) => sum + budgetRequestTotal(r), 0);
        const rejectedTotal = sorted
          .filter((r) => REJECTED_STATUSES.has(r.status))
          .reduce((sum, r) => sum + budgetRequestTotal(r), 0);

        return {
          department,
          requests: sorted,
          approvedTotal,
          pendingTotal,
          rejectedTotal,
          hasPendingFinance: sorted.some((r) => r.status === "L1_FROZEN"),
        };
      })
      .sort((a, b) => {
        if (a.hasPendingFinance !== b.hasPendingFinance) return a.hasPendingFinance ? -1 : 1;
        return a.department.localeCompare(b.department);
      });
  }, [roleScopedRequests, filter, viewerRole, yearFilter, search]);

  const hasCustomFilter = filter !== "ACTIVE" || yearFilter !== "ALL" || search.trim() !== "";
  const filterOptions = viewerRole === "FINANCE" ? FINANCE_FILTERS : PRINCIPAL_FILTERS;

  return (
    <div className="space-y-4">
      {/* Clear breakdown cards so a visitor immediately sees Approved vs Pending amounts */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Approved by Finance ({summary.approvedCount})</p>
              <p className="text-lg font-bold text-emerald-700">
                {isLoading ? "…" : formatCurrency(summary.approvedTotal)}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                {viewerRole === "FINANCE"
                  ? `Awaiting Finance (${summary.pendingCount})`
                  : `In Progress (${summary.pendingCount})`}
              </p>
              <p className="text-lg font-bold text-blue-700">
                {isLoading ? "…" : formatCurrency(summary.pendingTotal)}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-muted text-muted-foreground flex items-center justify-center shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Departments Shown</p>
              <p className="text-lg font-bold">
                {isLoading ? "…" : departments.length}
                {summary.rejectedCount > 0 && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    ({summary.rejectedCount} rejected hidden by default)
                  </span>
                )}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search department, title, HOD..."
            className="pl-8 h-9 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={yearFilter} onValueChange={setYearFilter}>
            <SelectTrigger className="w-36 h-9 text-xs">
              <SelectValue placeholder="All Years" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Years</SelectItem>
              {years.map((y) => (
                <SelectItem key={y} value={y}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filter} onValueChange={(v) => setFilter(v as ReportFilter)}>
            <SelectTrigger className="w-60 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filterOptions.map((f) => (
                <SelectItem key={f} value={f}>
                  {viewerRole === "FINANCE"
                    ? FINANCE_FILTER_LABELS[f]
                    : PRINCIPAL_FILTER_LABELS[f as (typeof PRINCIPAL_FILTERS)[number]]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasCustomFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-9 text-xs"
              onClick={() => {
                setFilter("ACTIVE");
                setYearFilter("ALL");
                setSearch("");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Reset
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : departments.length === 0 ? (
        <EmptyState
          title="No budget requests match this view"
          description={
            viewerRole === "FINANCE"
              ? "Requests submitted by Principals (Level 1 Freeze) or approved by Finance will appear here, grouped by department."
              : "Requests submitted by HODs will appear here, grouped by department."
          }
          icon={<Building2 className="h-8 w-8" />}
        />
      ) : (
        departments.map(({ department, requests: deptRequests, approvedTotal, pendingTotal, rejectedTotal }) => (
          <Card key={department}>
            <CardHeader className="pb-3 flex flex-wrap flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-sm">{department}</span>
                <span className="text-xs text-muted-foreground">
                  ({deptRequests.length} request{deptRequests.length === 1 ? "" : "s"})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {pendingTotal > 0 && (
                  <Badge variant="outline" className="bg-blue-50 text-blue-800 border-blue-200">
                    {viewerRole === "FINANCE" ? "Pending Finance" : "In Progress"}: {formatCurrency(pendingTotal)}
                  </Badge>
                )}
                {approvedTotal > 0 && (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200">
                    Approved: {formatCurrency(approvedTotal)}
                  </Badge>
                )}
                {rejectedTotal > 0 && (
                  <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
                    Rejected: {formatCurrency(rejectedTotal)}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {deptRequests.map((request) => (
                <RequestCard key={request.id} request={request} />
              ))}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
