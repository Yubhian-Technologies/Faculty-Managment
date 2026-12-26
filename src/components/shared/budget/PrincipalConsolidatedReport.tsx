"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Info,
  Layers,
  Pencil,
  Printer,
  RotateCcw,
  Search,
} from "lucide-react";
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
import { BudgetDepartmentReport } from "@/components/shared/budget/BudgetDepartmentReport";
import { BudgetOrderTimeline } from "@/components/shared/budget/BudgetTimelineDialog";
import {
  buildConsolidatedBudgetReport,
  type ConsolidatedStageFilter,
} from "@/lib/budget/consolidatedReport";
import type { BudgetUnitType } from "@/lib/budget/budgetUnits";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  budgetRequestTotal,
  itemTotal,
  type BudgetRequest,
} from "@/types";

const STAGE_LABELS: Record<ConsolidatedStageFilter, string> = {
  ALL_ACTIVE: "All Active (Exclude Rejected)",
  ACCEPTED_AND_UP: "Accepted by Principal & Forward",
  FINANCE_APPROVED: "Finance Approved Only",
  PENDING_ONLY: "Pending Submission / Verification",
  ALL: "All (Including Rejected)",
};

export function PrincipalConsolidatedReport({
  requests,
  isLoading,
  editBasePath,
}: {
  requests: BudgetRequest[];
  isLoading: boolean;
  /** Optional base path for an "Inspect / Edit" link (e.g. "/college-office/budget/requests"). */
  editBasePath?: string;
}) {
  const router = useRouter();
  const [view, setView] = useState<"units" | "categories" | "breakdown">("units");
  const [yearFilter, setYearFilter] = useState("ALL");
  const [unitTypeFilter, setUnitTypeFilter] = useState<"ALL" | BudgetUnitType>("ALL");
  const [stageFilter, setStageFilter] = useState<ConsolidatedStageFilter>("ALL_ACTIVE");
  const [search, setSearch] = useState("");
  const [selectedRequest, setSelectedRequest] = useState<BudgetRequest | null>(null);
  const [modalTab, setModalTab] = useState<"details" | "history">("details");
  const [isExporting, setIsExporting] = useState(false);

  const years = useMemo(
    () => Array.from(new Set(requests.map((r) => r.academicYear).filter(Boolean))).sort().reverse(),
    [requests]
  );

  const report = useMemo(
    () =>
      buildConsolidatedBudgetReport(requests, {
        academicYear: yearFilter,
        unitTypeFilter,
        stageFilter,
        search,
      }),
    [requests, yearFilter, unitTypeFilter, stageFilter, search]
  );

  const hasFilters =
    yearFilter !== "ALL" || unitTypeFilter !== "ALL" || stageFilter !== "ALL_ACTIVE" || search.trim() !== "";

  async function exportExcel() {
    setIsExporting(true);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();

      const summarySheet = wb.addWorksheet("Consolidated Summary");
      summarySheet.columns = [
        { header: "S.No", key: "sno", width: 8 },
        { header: "Department / Office Unit", key: "department", width: 32 },
        { header: "Type", key: "unitType", width: 18 },
        { header: "Budget Title", key: "title", width: 28 },
        { header: "Academic Year", key: "year", width: 14 },
        { header: "Submitted By", key: "owner", width: 22 },
        { header: "Status", key: "status", width: 22 },
        { header: "Non Recurring (INR)", key: "nonRecurring", width: 20 },
        { header: "Recurring (INR)", key: "recurring", width: 20 },
        { header: "Total (INR)", key: "total", width: 20 },
      ];
      summarySheet.getRow(1).font = { bold: true };

      report.unitRows.forEach((row, idx) => {
        summarySheet.addRow({
          sno: idx + 1,
          department: row.request.department,
          unitType: row.unitType === "OFFICE_UNIT" ? "Office / Cell" : "Academic Dept",
          title: row.request.title,
          year: row.request.academicYear,
          owner: row.request.hodName || "-",
          status: row.request.status,
          nonRecurring: row.nonRecurringTotal,
          recurring: row.effectiveRecurringTotal,
          total: row.effectiveTotal,
        });
      });

      const totalRow = summarySheet.addRow({
        sno: "",
        department: "GRAND TOTAL (All Departments & Offices)",
        unitType: `${report.academicDeptCount} Depts · ${report.officeUnitCount} Offices`,
        title: "",
        year: yearFilter === "ALL" ? "All Years" : yearFilter,
        owner: "",
        status: "",
        nonRecurring: report.nonRecurringTotal,
        recurring: report.recurringTotal,
        total: report.grandTotal,
      });
      totalRow.font = { bold: true };

      const catSheet = wb.addWorksheet("Category Summary");
      catSheet.columns = [
        { header: "S.No", key: "sno", width: 8 },
        { header: "Section", key: "section", width: 16 },
        { header: "Category", key: "category", width: 42 },
        { header: "Units", key: "units", width: 40 },
        { header: "Items Count", key: "items", width: 14 },
        { header: "Total (INR)", key: "total", width: 20 },
      ];
      catSheet.getRow(1).font = { bold: true };

      report.categoryRows.forEach((c, idx) => {
        catSheet.addRow({
          sno: idx + 1,
          section: c.section,
          category: c.category,
          units: c.unitNames.join(", "),
          items: c.itemCount,
          total: c.total,
        });
      });

      const itemSheet = wb.addWorksheet("All Line Items");
      itemSheet.columns = [
        { header: "Department / Unit", key: "department", width: 28 },
        { header: "Type", key: "unitType", width: 14 },
        { header: "Academic Year", key: "year", width: 14 },
        { header: "Section", key: "section", width: 14 },
        { header: "Category", key: "category", width: 32 },
        { header: "Sub-Category", key: "subCategory", width: 28 },
        { header: "Item", key: "item", width: 28 },
        { header: "Description", key: "description", width: 30 },
        { header: "Specifications", key: "specification", width: 26 },
        { header: "Quantity", key: "quantity", width: 12 },
        { header: "Unit Price (INR)", key: "price", width: 16 },
        { header: "Amount (INR)", key: "amount", width: 16 },
        { header: "Justification", key: "justification", width: 30 },
      ];
      itemSheet.getRow(1).font = { bold: true };

      for (const row of report.unitRows) {
        const r = row.request;
        for (const [sec, groups] of [
          ["Non Recurring", r.nonRecurring ?? []] as const,
          ["Recurring", r.recurring ?? []] as const,
        ]) {
          for (const g of groups) {
            for (const it of g.items ?? []) {
              const sub = it.subCategory ?? g.subCategory ?? "";
              itemSheet.addRow({
                department: r.department,
                unitType: row.unitType === "OFFICE_UNIT" ? "Office / Cell" : "Academic Dept",
                year: r.academicYear,
                section: sec,
                category: g.category,
                subCategory: sub,
                item: it.title,
                description: it.description,
                specification: it.extras?.specification ?? "",
                quantity: it.extras?.quantity || "1",
                price: it.price,
                amount: itemTotal(it, g.category, sub || undefined),
                justification: it.extras?.justification ?? "",
              });
            }
          }
        }
      }

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `consolidated-budget-report-${yearFilter === "ALL" ? "all-years" : yearFilter}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Institution-wide Consolidated Totals */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Units Included</p>
            <p className="text-xl font-bold mt-1">{isLoading ? "…" : report.unitRows.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {report.academicDeptCount} Dept(s) · {report.officeUnitCount} Office/Cell(s)
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Recurring</p>
            <p className="text-xl font-bold mt-1 tabular-nums">
              {isLoading ? "…" : formatCurrency(report.recurringTotal)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Non Recurring</p>
            <p className="text-xl font-bold mt-1 tabular-nums">
              {isLoading ? "…" : formatCurrency(report.nonRecurringTotal)}
            </p>
          </CardContent>
        </Card>
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-primary">Consolidated Expenditure Total</p>
            <p className="text-2xl font-bold text-primary mt-1 tabular-nums">
              {isLoading ? "…" : formatCurrency(report.grandTotal)}
            </p>
          </CardContent>
        </Card>
      </div>

      {!isLoading && report.totalIncome > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card className="border-emerald-200 bg-emerald-50/40">
            <CardContent className="p-4">
              <p className="text-xs font-medium text-emerald-800">Projected College Income</p>
              <p className="text-xl font-bold text-emerald-900 mt-1 tabular-nums">
                {formatCurrency(report.totalIncome)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Surplus before CapEx (E = Income − Recurring)</p>
              <p className={`text-xl font-bold mt-1 tabular-nums ${report.surplusBeforeCapex < 0 ? "text-red-600" : "text-emerald-700"}`}>
                {formatCurrency(report.surplusBeforeCapex)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Net Surplus / Deficit after CapEx (E − F)</p>
              <p className={`text-xl font-bold mt-1 tabular-nums ${report.netSurplusAfterCapex < 0 ? "text-red-600" : "text-emerald-700"}`}>
                {formatCurrency(report.netSurplusAfterCapex)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {!isLoading && report.hasAuthoritativeRndOffice && report.deptRoughRndTotal > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs text-blue-950">
          <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
          <span>
            <strong>R&amp;D Consolidated Precedence Applied:</strong> R&amp;D Office&apos;s consolidated R&amp;D budget ({formatCurrency(report.rndOfficeTotal)}) is counted in Consolidated Totals. Academic departments&apos; rough R&amp;D estimates ({formatCurrency(report.deptRoughRndTotal)}) remain visible per department for reference and are excluded from the institution grand total to prevent double-counting.
          </span>
        </div>
      )}

      {/* View Switcher + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border bg-muted/50 p-1">
          <Button
            type="button"
            size="sm"
            variant={view === "units" ? "default" : "ghost"}
            onClick={() => setView("units")}
            className="gap-1.5"
          >
            <Building2 className="h-3.5 w-3.5" />
            Consolidated Unit Sheet
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view === "categories" ? "default" : "ghost"}
            onClick={() => setView("categories")}
            className="gap-1.5"
          >
            <Layers className="h-3.5 w-3.5" />
            Category Summary
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view === "breakdown" ? "default" : "ghost"}
            onClick={() => setView("breakdown")}
            className="gap-1.5"
          >
            <FileText className="h-3.5 w-3.5" />
            Department &amp; Unit Details
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void exportExcel()}
            loading={isExporting}
            disabled={isLoading || report.unitRows.length === 0}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />
            Export Excel
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => window.print()}
            disabled={isLoading || report.unitRows.length === 0}
          >
            <Printer className="h-3.5 w-3.5 mr-1.5" />
            Print
          </Button>
        </div>
      </div>

      {/* Filters Bar */}
      {view !== "breakdown" && (
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search department, office, title..."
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

            <Select value={unitTypeFilter} onValueChange={(v) => setUnitTypeFilter(v as "ALL" | BudgetUnitType)}>
              <SelectTrigger className="w-48 h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Units (Depts + Offices)</SelectItem>
                <SelectItem value="DEPARTMENT">Academic Departments Only</SelectItem>
                <SelectItem value="OFFICE_UNIT">Offices &amp; Cells Only</SelectItem>
              </SelectContent>
            </Select>

            <Select value={stageFilter} onValueChange={(v) => setStageFilter(v as ConsolidatedStageFilter)}>
              <SelectTrigger className="w-56 h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(STAGE_LABELS) as ConsolidatedStageFilter[]).map((k) => (
                  <SelectItem key={k} value={k}>{STAGE_LABELS[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {hasFilters && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-9 text-xs"
                onClick={() => {
                  setYearFilter("ALL");
                  setUnitTypeFilter("ALL");
                  setStageFilter("ALL_ACTIVE");
                  setSearch("");
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1" />
                Reset
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Tab Content */}
      {view === "breakdown" ? (
        <BudgetDepartmentReport requests={requests} isLoading={isLoading} viewerRole="PRINCIPAL" />
      ) : isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : report.unitRows.length === 0 ? (
        <EmptyState
          title="No budget entries match this view"
          description="Submitted and pending budgets from departments, Library, Exam Cell, Placement, R&D, College Office, and PD will appear here."
          icon={<Download className="h-8 w-8" />}
        />
      ) : view === "units" ? (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">
              Consolidated Department &amp; Office Budget Statement
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 border-b">
                    <tr>
                      <th className="px-3 py-2.5 text-center font-medium text-muted-foreground w-12">S.No</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Department / Office Unit</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Type</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Year</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Status</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground">Non Recurring</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground">Recurring</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground">Total Budget</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground print:hidden" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.unitRows.map((row, idx) => (
                      <tr key={row.request.id} className="bg-background hover:bg-muted/20">
                        <td className="px-3 py-2.5 text-center text-muted-foreground font-medium">{idx + 1}</td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold">{row.request.department}</p>
                          <p className="text-xs text-muted-foreground">
                            {row.request.title} · {row.request.hodName || "Unassigned"}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge
                            variant="outline"
                            className={
                              row.unitType === "OFFICE_UNIT"
                                ? "bg-violet-50 text-violet-800 border-violet-200 text-xs"
                                : "bg-blue-50 text-blue-800 border-blue-200 text-xs"
                            }
                          >
                            {row.unitType === "OFFICE_UNIT" ? "Office / Cell" : "Academic Dept"}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{row.request.academicYear}</td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={row.request.status} />
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          {formatCurrency(row.nonRecurringTotal)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <span>{formatCurrency(row.effectiveRecurringTotal)}</span>
                          {report.hasAuthoritativeRndOffice && row.deptRoughRndTotal > 0 && (
                            <span className="block text-[10px] text-muted-foreground">
                              excl. {formatCurrency(row.deptRoughRndTotal)} rough R&amp;D
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatCurrency(row.effectiveTotal)}
                        </td>
                        <td className="px-3 py-2.5 text-right print:hidden">
                          <div className="inline-flex items-center gap-1.5">
                            {editBasePath && (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                onClick={() => router.push(`${editBasePath}/${row.request.id}`)}
                              >
                                <Pencil className="h-3.5 w-3.5 mr-1" />
                                Inspect / Edit
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setModalTab("details");
                                setSelectedRequest(row.request);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" />
                              Details
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end">
              <div className="w-full sm:max-w-sm rounded-lg border bg-card p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-6 text-sm">
                  <span className="text-muted-foreground font-medium">Recurring (All Units)</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(report.recurringTotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-6 text-sm">
                  <span className="text-muted-foreground font-medium">Non Recurring (All Units)</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(report.nonRecurringTotal)}</span>
                </div>
                <div className="border-t pt-3 mt-1 flex items-baseline justify-between gap-6">
                  <span className="text-base sm:text-lg font-bold text-foreground">Total</span>
                  <span className="text-2xl font-bold text-primary tabular-nums">
                    {formatCurrency(report.grandTotal)}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">Category-Wise Consolidated Totals (All Units)</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 border-b">
                    <tr>
                      <th className="px-3 py-2.5 text-center font-medium text-muted-foreground w-12">S.No</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Type</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Category</th>
                      <th className="px-3 py-2.5 text-left font-medium text-muted-foreground">Departments / Offices</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground">Items</th>
                      <th className="px-3 py-2.5 text-right font-medium text-muted-foreground">Total Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.categoryRows.map((cat, idx) => (
                      <tr key={`${cat.section}_${cat.category}`} className="bg-background">
                        <td className="px-3 py-2.5 text-center text-muted-foreground font-medium">{idx + 1}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Badge variant="outline" className="text-xs">{cat.section}</Badge>
                        </td>
                        <td className="px-3 py-2.5 font-medium">{cat.category}</td>
                        <td className="px-3 py-2.5 text-xs text-muted-foreground">
                          {cat.unitNames.join(", ")}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{cat.itemCount}</td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatCurrency(cat.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end">
              <div className="w-full sm:max-w-sm rounded-lg border bg-card p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-6 text-sm">
                  <span className="text-muted-foreground font-medium">Recurring</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(report.recurringTotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-6 text-sm">
                  <span className="text-muted-foreground font-medium">Non Recurring</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(report.nonRecurringTotal)}</span>
                </div>
                <div className="border-t pt-3 mt-1 flex items-baseline justify-between gap-6">
                  <span className="text-base sm:text-lg font-bold text-foreground">Total</span>
                  <span className="text-2xl font-bold text-primary tabular-nums">
                    {formatCurrency(report.grandTotal)}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Details Modal */}
      <Dialog open={!!selectedRequest} onOpenChange={(o) => { if (!o) setSelectedRequest(null); }}>
        <DialogContent className="max-w-5xl max-h-[88vh] overflow-y-auto" aria-describedby={undefined}>
          {selectedRequest && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <DialogTitle>{selectedRequest.title}</DialogTitle>
                      <StatusBadge status={selectedRequest.status} />
                    </div>
                    <DialogDescription>
                      {selectedRequest.department} · AY {selectedRequest.academicYear} · Submitted by{" "}
                      {selectedRequest.hodName || "Unit Head"} · {formatCurrency(budgetRequestTotal(selectedRequest))}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="inline-flex items-center gap-1 rounded-xl border bg-muted/50 p-1 w-fit">
                <Button
                  type="button"
                  size="sm"
                  variant={modalTab === "details" ? "default" : "ghost"}
                  onClick={() => setModalTab("details")}
                  className="gap-1.5"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Item Details
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={modalTab === "history" ? "default" : "ghost"}
                  onClick={() => setModalTab("history")}
                  className="gap-1.5"
                >
                  <History className="h-3.5 w-3.5" />
                  History
                </Button>
              </div>

              {modalTab === "details" ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border bg-muted/20 p-3 text-sm">
                    <div>
                      <Label className="text-xs text-muted-foreground font-normal">Department / Unit</Label>
                      <p className="font-medium">{selectedRequest.department}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground font-normal">Academic Year</Label>
                      <p className="font-medium">{selectedRequest.academicYear}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground font-normal">Requested Date</Label>
                      <p className="font-medium">
                        {selectedRequest.requestDate
                          ? formatDateTime(new Date(selectedRequest.requestDate))
                          : formatDate(selectedRequest.createdAt)}
                      </p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground font-normal">Total Amount</Label>
                      <p className="font-semibold">{formatCurrency(budgetRequestTotal(selectedRequest))}</p>
                    </div>
                  </div>
                  {(() => {
                    const tpl = getBudgetTemplateForUnit(selectedRequest.unitRole);
                    return (
                      <>
                        {(tpl.hasIncome || (selectedRequest.income ?? []).length > 0) && (
                          <BudgetCategorySection
                            label="Income (Projected Revenue)"
                            categories={tpl.incomeCategories}
                            subCategoriesMap={tpl.subCategories}
                            groups={selectedRequest.income ?? []}
                            readOnly
                          />
                        )}
                        <BudgetCategorySection
                          label="Non Recurring"
                          categories={tpl.nonRecurringCategories}
                          subCategoriesMap={tpl.subCategories}
                          groups={selectedRequest.nonRecurring}
                          readOnly
                        />
                        <BudgetCategorySection
                          label="Recurring"
                          categories={tpl.recurringCategories}
                          subCategoriesMap={tpl.subCategories}
                          groups={selectedRequest.recurring}
                          readOnly
                        />
                        <BudgetTotalsSummary
                          income={selectedRequest.income}
                          isCollegeOffice={tpl.isCollegeOfficeTemplate}
                          nonRecurring={selectedRequest.nonRecurring}
                          recurring={selectedRequest.recurring}
                        />
                      </>
                    );
                  })()}
                </div>
              ) : (
                <BudgetOrderTimeline request={selectedRequest} />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
