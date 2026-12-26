"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, History, FileText, RefreshCw, Eye, RotateCcw, ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { BudgetCycleSummaryCards } from "./BudgetCycleSummaryCards";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { useAuthStore } from "@/store/authStore";
import { formatDate, formatDateTime, formatCurrency } from "@/lib/utils";
import { type FinanceBudget, type BudgetRequest, type BudgetCycle } from "@/types";

type BudgetRow = FinanceBudget & Record<string, unknown>;

interface DepartmentGroup extends Record<string, unknown> {
  department: string;
  count: number;
  totalAllocated: number;
  totalUtilized: number;
  totalRemaining: number;
  statusSummary: string;
  budgets: BudgetRow[];
}

const STATUS_COLOR: Record<string, string> = {
  ACTIVE: "bg-green-100 text-green-800 border-green-200",
  REVISED: "bg-orange-100 text-orange-800 border-orange-200",
  CLOSED: "bg-gray-100 text-gray-800 border-gray-200",
};

function groupByDepartment(budgets: BudgetRow[]): DepartmentGroup[] {
  const map = new Map<string, BudgetRow[]>();
  for (const b of budgets) {
    const list = map.get(b.department) ?? [];
    list.push(b);
    map.set(b.department, list);
  }
  return Array.from(map.entries())
    .map(([department, rows]) => {
      const statusCounts: Record<string, number> = {};
      for (const r of rows) statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
      return {
        department,
        count: rows.length,
        totalAllocated: rows.reduce((s, r) => s + r.allocatedAmount, 0),
        totalUtilized: rows.reduce((s, r) => s + r.utilizedAmount, 0),
        totalRemaining: rows.reduce((s, r) => s + (r.allocatedAmount - r.utilizedAmount), 0),
        statusSummary: Object.entries(statusCounts)
          .map(([status, n]) => `${n} ${status.charAt(0)}${status.slice(1).toLowerCase()}`)
          .join(" · "),
        budgets: rows,
      };
    })
    .sort((a, b) => a.department.localeCompare(b.department));
}

export default function FinanceBudgetPage() {
  const router = useRouter();
  const selectedCollegeId = useAuthStore((s) => s.selectedCollegeId);
  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [historyTarget, setHistoryTarget] = useState<BudgetRow | null>(null);
  const [sourceRequest, setSourceRequest] = useState<BudgetRequest | null>(null);
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [selectedDeptName, setSelectedDeptName] = useState<string | null>(null);
  const [currentCycle, setCurrentCycle] = useState<BudgetCycle | null>(null);
  const [cycleRequests, setCycleRequests] = useState<BudgetRequest[]>([]);
  const [fiscalYearFilter, setFiscalYearFilter] = useState<string>("AUTO");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const fiscalYears = useMemo(
    () =>
      Array.from(new Set(budgets.map((b) => b.fiscalYear).filter(Boolean)))
        .sort()
        .reverse(),
    [budgets]
  );

  const effectiveYear =
    fiscalYearFilter === "AUTO"
      ? (currentCycle?.financialYear && fiscalYears.includes(currentCycle.financialYear)
          ? currentCycle.financialYear
          : fiscalYears[0] ?? "ALL")
      : fiscalYearFilter;

  const filteredBudgets = useMemo(() => {
    return budgets.filter((b) => {
      if (effectiveYear !== "ALL" && b.fiscalYear !== effectiveYear) return false;
      if (statusFilter === "OPEN" && b.status === "CLOSED") return false;
      if (statusFilter !== "ALL" && statusFilter !== "OPEN" && b.status !== statusFilter) return false;
      return true;
    });
  }, [budgets, effectiveYear, statusFilter]);

  const groups = useMemo(() => groupByDepartment(filteredBudgets), [filteredBudgets]);
  // Derived by name (not a captured object) so the dialog reflects live totals
  // after a Revise/Close reload recomputes `groups`, instead of freezing on
  // whatever snapshot was selected at click time.
  const selectedDept = groups.find((g) => g.department === selectedDeptName) ?? null;

  async function viewSourceRequest(requestId: string) {
    setIsLoadingSource(true);
    try {
      const res = await collegeFetch(`/api/college/budget-requests/${requestId}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { request: BudgetRequest };
      setSourceRequest(data.request);
    } catch {
      toast({ variant: "destructive", title: "Unable to load original request" });
    } finally {
      setIsLoadingSource(false);
    }
  }

  function load() {
    setIsLoading(true);
    collegeFetch("/api/college/finance-budgets")
      .then((r) => r.json() as Promise<{ budgets: BudgetRow[] }>)
      .then((d) => setBudgets(d.budgets ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load budgets" }))
      .finally(() => setIsLoading(false));
  }

  async function loadCycle() {
    try {
      const res = await collegeFetch("/api/college/budget-cycles");
      const d = (await res.json()) as { cycles?: BudgetCycle[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? `Request failed (${res.status})`);

      const cycles = d.cycles ?? [];
      const latest = cycles[0] ?? null;
      setCurrentCycle(latest);
      if (!latest) { setCycleRequests([]); return; }

      const res2 = await collegeFetch(`/api/college/budget-requests?budgetCycleId=${latest.id}`);
      const d2 = (await res2.json()) as { requests?: BudgetRequest[]; error?: string };
      if (!res2.ok) throw new Error(d2.error ?? `Request failed (${res2.status})`);
      setCycleRequests(d2.requests ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to load budget cycle", description: err instanceof Error ? err.message : undefined });
    }
  }

  useEffect(() => {
    load();
    loadCycle();
  }, [selectedCollegeId]);

  const cycleSubmitted = cycleRequests.filter((r) => r.status !== "PENDING_SUBMISSION").length;
  const cyclePending = cycleRequests.filter((r) => r.status === "PENDING_SUBMISSION").length;

  async function handleClose(budget: BudgetRow) {
    try {
      const res = await collegeFetch(`/api/college/finance-budgets/${budget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CLOSE" }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Budget closed" });
      load();
    } catch {
      toast({ variant: "destructive", title: "Unable to close budget" });
    }
  }

  const budgetColumns: Column<BudgetRow>[] = [
    { key: "purpose", header: "Purpose" },
    { key: "fiscalYear", header: "Financial Year" },
    { key: "allocatedAmount", header: "Allocated", render: (row) => formatCurrency(row.allocatedAmount) },
    { key: "utilizedAmount", header: "Utilized", render: (row) => formatCurrency(row.utilizedAmount) },
    {
      key: "remaining", header: "Remaining",
      render: (row) => formatCurrency(row.allocatedAmount - row.utilizedAmount),
    },
    {
      key: "status", header: "Status",
      render: (row) => <Badge variant="outline" className={STATUS_COLOR[row.status]}>{row.status}</Badge>,
    },
    {
      key: "actions", header: "", className: "text-right",
      render: (row) => (
        <div className="flex items-center gap-1 justify-end">
          {row.sourceRequestId && (
            <Button size="sm" variant="ghost" onClick={() => void viewSourceRequest(row.sourceRequestId as string)} loading={isLoadingSource}>
              <FileText className="h-3.5 w-3.5" />
            </Button>
          )}
          {row.revisions?.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setHistoryTarget(row)}>
              <History className="h-3.5 w-3.5" />
            </Button>
          )}
          {row.status !== "CLOSED" && (
            <>
              <Button size="sm" variant="outline" onClick={() => router.push(`/finance/budget/${row.id}/revise`)}>Revise</Button>
              <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void handleClose(row)}>Close</Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const groupColumns: Column<DepartmentGroup>[] = [
    { key: "department", header: "Department" },
    { key: "count", header: "Budgets", render: (g) => String(g.count) },
    { key: "totalAllocated", header: "Allocated", render: (g) => formatCurrency(g.totalAllocated) },
    { key: "totalUtilized", header: "Utilized", render: (g) => formatCurrency(g.totalUtilized) },
    { key: "totalRemaining", header: "Remaining", render: (g) => formatCurrency(g.totalRemaining) },
    { key: "statusSummary", header: "Status", hideOnMobile: true },
    {
      key: "actions",
      header: "",
      excludeFromCsv: true,
      className: "text-right",
      render: (g) => (
        <Button
          size="sm"
          variant="outline"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedDeptName(g.department);
          }}
        >
          <Eye className="h-3.5 w-3.5 mr-1" />
          Details
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget Management"
        description="Track department budgets approved in the budget cycle."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => router.push("/finance/budget/report")}>
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Budget Report
            </Button>
            <Button variant="outline" size="sm" onClick={() => { load(); loadCycle(); }} loading={isLoading}>
              <RefreshCw className="h-4 w-4 mr-1" />
              Refresh
            </Button>
            <Button onClick={() => router.push("/finance/budget/new")}>
              <Plus className="h-4 w-4 mr-1" />
              Release Budget Cycle
            </Button>
          </div>
        }
      />

      <BudgetCycleSummaryCards
        cycle={currentCycle}
        totalDepartments={cycleRequests.length}
        submitted={cycleSubmitted}
        pending={cyclePending}
      />

      <DataTable
        data={groups}
        columns={groupColumns}
        isLoading={isLoading}
        searchPlaceholder="Search by department..."
        searchKeys={["department"]}
        csvFilename={effectiveYear !== "ALL" ? `finance-budgets-${effectiveYear}` : "finance-budgets-by-department"}
        emptyTitle="No budgets found"
        emptyDescription={
          effectiveYear !== "ALL" || statusFilter !== "ALL"
            ? "No department budgets match the selected financial year or status filter."
            : "Create a budget to start tracking allocations and utilization."
        }
        keyExtractor={(g) => g.department}
        onRowClick={(g) => setSelectedDeptName(g.department)}
        filterComponent={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={effectiveYear} onValueChange={setFiscalYearFilter}>
              <SelectTrigger className="w-[170px] h-9 text-xs">
                <SelectValue placeholder="Financial Year" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Financial Years</SelectItem>
                {fiscalYears.map((fy) => (
                  <SelectItem key={fy} value={fy}>FY {fy}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[165px] h-9 text-xs">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="OPEN">Active &amp; Revised</SelectItem>
                <SelectItem value="ACTIVE">Active Only</SelectItem>
                <SelectItem value="REVISED">Revised Only</SelectItem>
                <SelectItem value="CLOSED">Closed Only</SelectItem>
              </SelectContent>
            </Select>
            {(fiscalYearFilter !== "AUTO" || statusFilter !== "ALL") && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-9 text-xs"
                onClick={() => {
                  setFiscalYearFilter("AUTO");
                  setStatusFilter("ALL");
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1" />
                Reset
              </Button>
            )}
          </div>
        }
      />

      {/* Department budget overview dialog */}
      <Dialog open={!!selectedDeptName} onOpenChange={(o) => { if (!o) setSelectedDeptName(null); }}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>
              Budget Overview - {selectedDept?.department}
              {effectiveYear !== "ALL" ? ` (FY ${effectiveYear})` : ""}
            </DialogTitle>
          </DialogHeader>
          {selectedDept && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Total Allocated</p>
                  <p className="text-lg font-semibold">{formatCurrency(selectedDept.totalAllocated)}</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Total Utilized</p>
                  <p className="text-lg font-semibold">{formatCurrency(selectedDept.totalUtilized)}</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Total Remaining</p>
                  <p className="text-lg font-semibold">{formatCurrency(selectedDept.totalRemaining)}</p>
                </div>
              </div>
              <DataTable
                data={selectedDept.budgets}
                columns={budgetColumns}
                searchPlaceholder="Search by purpose..."
                searchKeys={["purpose", "fiscalYear"]}
                csvFilename={`finance-budgets-${selectedDept.department}`}
                emptyTitle="No budgets"
                keyExtractor={(row) => row.id}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Revision history dialog */}
      <Dialog open={!!historyTarget} onOpenChange={(o) => { if (!o) setHistoryTarget(null); }}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Revision History - {historyTarget?.department}</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-80 overflow-y-auto">
            {historyTarget?.revisions.map((rev, i) => (
              <div key={i} className="rounded-md border p-3 text-sm space-y-1">
                <div className="flex justify-between font-medium">
                  <span>{formatCurrency(rev.previousAmount)} → {formatCurrency(rev.revisedAmount)}</span>
                  <span className="text-xs text-muted-foreground">{formatDate(rev.revisedAt)}</span>
                </div>
                <p className="text-muted-foreground">{rev.reason}</p>
                <p className="text-xs text-muted-foreground">by {rev.revisedByName}</p>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Original request dialog */}
      <Dialog open={!!sourceRequest} onOpenChange={(o) => { if (!o) setSourceRequest(null); }}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Original Request - {sourceRequest?.title}</DialogTitle></DialogHeader>
          {sourceRequest && (() => {
            const tpl = getBudgetTemplateForUnit(sourceRequest.unitRole);
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    Submitted by {sourceRequest.hodName} ({sourceRequest.department}), academic year {sourceRequest.academicYear}
                    {sourceRequest.requestDate ? `, requested on ${formatDateTime(new Date(sourceRequest.requestDate))}` : ""}
                  </p>
                  <BudgetHistoryButton request={sourceRequest} />
                </div>
                {(tpl.hasIncome || (sourceRequest.income ?? []).length > 0) && (
                  <BudgetCategorySection
                    label="Income (Projected Revenue — Informational Only)"
                    categories={tpl.incomeCategories}
                    subCategoriesMap={tpl.subCategories}
                    groups={sourceRequest.income ?? []}
                    readOnly
                  />
                )}
                <BudgetCategorySection
                  label="Non Recurring"
                  categories={tpl.nonRecurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={sourceRequest.nonRecurring}
                  readOnly
                />
                <BudgetCategorySection
                  label="Recurring"
                  categories={tpl.recurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={sourceRequest.recurring}
                  readOnly
                />
                <BudgetTotalsSummary
                  income={sourceRequest.income}
                  isCollegeOffice={tpl.isCollegeOfficeTemplate}
                  nonRecurring={sourceRequest.nonRecurring}
                  recurring={sourceRequest.recurring}
                />
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
