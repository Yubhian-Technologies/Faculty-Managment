"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Wallet, ClipboardCheck, IndianRupee, ShoppingCart, Building2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { fetchWithSessionRefresh } from "@/lib/auth/refreshClientSession";
import { formatCurrency } from "@/lib/utils";
import type {
  BudgetCycle,
  BudgetRequest,
  FinanceBudget,
  FinanceBudgetRequest,
  FinancePurchaseClearance,
  IndentRequest,
} from "@/types";

export default function FinanceDashboard() {
  const user = useAuthStore((s) => s.user);
  const selectedCollegeId = useAuthStore((s) => s.selectedCollegeId);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);

  const [budgets, setBudgets] = useState<FinanceBudget[] | null>(null);
  const [cycles, setCycles] = useState<BudgetCycle[]>([]);
  const [fiscalYearFilter, setFiscalYearFilter] = useState<string>("AUTO");
  const [pendingApprovals, setPendingApprovals] = useState<number | null>(null);
  const [pendingClearances, setPendingClearances] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [
          budgetsList,
          cyclesList,
          manualBudgetReqs,
          deptBudgetReqs,
          emergencyNonGoods,
          indentOverview,
        ] = await Promise.all([
          collegeFetch("/api/college/finance-budgets")
            .then((r) => (r.ok ? (r.json() as Promise<{ budgets?: FinanceBudget[] }>) : { budgets: [] }))
            .then((d) => d.budgets ?? []),
          collegeFetch("/api/college/budget-cycles")
            .then((r) => (r.ok ? (r.json() as Promise<{ cycles?: BudgetCycle[] }>) : { cycles: [] }))
            .then((d) => d.cycles ?? []),
          collegeFetch("/api/college/finance-budget-requests?status=PENDING")
            .then((r) => (r.ok ? (r.json() as Promise<{ requests?: FinanceBudgetRequest[] }>) : { requests: [] }))
            .then((d) => d.requests ?? []),
          fetchWithSessionRefresh("/api/finance/budget-requests/overview?status=L1_FROZEN")
            .then((r) => (r.ok ? (r.json() as Promise<{ requests?: BudgetRequest[] }>) : { requests: [] }))
            .then((d) => d.requests ?? []),
          fetchWithSessionRefresh("/api/finance/budget-requests/overview?status=FINANCE_APPROVED&isEmergency=true")
            .then((r) => (r.ok ? (r.json() as Promise<{ requests?: BudgetRequest[] }>) : { requests: [] }))
            .then((d) =>
              (d.requests ?? []).filter((r) => r.emergencyType === "NON_GOODS" && !r.reportFileUrl)
            ),
          fetchWithSessionRefresh("/api/purchase/indents/overview")
            .then((r) =>
              r.ok
                ? (r.json() as Promise<{
                    indents?: IndentRequest[];
                    clearances?: FinancePurchaseClearance[];
                  }>)
                : { indents: [], clearances: [] }
            ),
        ]);

        if (cancelled) return;
        setBudgets(budgetsList);
        setCycles(cyclesList);
        setPendingApprovals(
          deptBudgetReqs.length + manualBudgetReqs.length + emergencyNonGoods.length
        );
        const pendingIndentsCount = (indentOverview.indents ?? []).filter(
          (i) => i.status === "PENDING_FINANCE_REVIEW" || i.status === "PO_PENDING_FINANCE"
        ).length;
        const pendingClearanceCount = (indentOverview.clearances ?? []).filter(
          (c) => c.status === "PENDING_FINANCE_REVIEW"
        ).length;
        setPendingClearances(pendingIndentsCount + pendingClearanceCount);
      } catch {
        // Keep loading placeholders clean without noisy error bursts on initial load
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCollegeId]);

  const fiscalYears = useMemo(() => {
    const list = (budgets ?? []).map((b) => b.fiscalYear).filter(Boolean);
    return Array.from(new Set(list)).sort().reverse();
  }, [budgets]);

  const latestCycleYear = cycles[0]?.financialYear;
  const effectiveYear =
    fiscalYearFilter === "AUTO"
      ? (latestCycleYear && fiscalYears.includes(latestCycleYear)
          ? latestCycleYear
          : fiscalYears[0] ?? "ALL")
      : fiscalYearFilter;

  const yearBudgets = useMemo(() => {
    if (!budgets) return null;
    if (effectiveYear === "ALL") return budgets;
    return budgets.filter((b) => b.fiscalYear === effectiveYear);
  }, [budgets, effectiveYear]);

  const totalAllocated = yearBudgets
    ? yearBudgets.reduce((s, b) => s + (b.allocatedAmount ?? 0), 0)
    : null;
  const totalUtilized = yearBudgets
    ? yearBudgets.reduce((s, b) => s + (b.utilizedAmount ?? 0), 0)
    : null;

  const departmentRows = useMemo(() => {
    const map = new Map<
      string,
      { department: string; count: number; allocated: number; utilized: number; activeCount: number }
    >();
    for (const b of yearBudgets ?? []) {
      const entry = map.get(b.department) ?? {
        department: b.department,
        count: 0,
        allocated: 0,
        utilized: 0,
        activeCount: 0,
      };
      entry.count += 1;
      entry.allocated += b.allocatedAmount ?? 0;
      entry.utilized += b.utilizedAmount ?? 0;
      if (b.status !== "CLOSED") entry.activeCount += 1;
      map.set(b.department, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.department.localeCompare(b.department));
  }, [yearBudgets]);

  const fmt = (n: number | null) => (n === null ? "…" : formatCurrency(n));
  const fmtCount = (n: number | null) => (n === null ? "…" : String(n));

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user?.name ?? "Finance"}`}
        description={
          effectiveYear !== "ALL"
            ? `Budgets, approvals, payments and utilization for FY ${effectiveYear}.`
            : "Budgets, approvals, payments and financial reports."
        }
        actions={
          fiscalYears.length > 0 ? (
            <Select value={effectiveYear} onValueChange={setFiscalYearFilter}>
              <SelectTrigger className="w-44 h-9 text-xs">
                <SelectValue placeholder="Financial Year" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Financial Years</SelectItem>
                {fiscalYears.map((fy) => (
                  <SelectItem key={fy} value={fy}>FY {fy}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[
          {
            label: effectiveYear !== "ALL" ? `Total Allocated (FY ${effectiveYear})` : "Total Allocated",
            value: fmt(totalAllocated),
            icon: Wallet,
            color: "text-blue-600 bg-blue-50",
            href: "/finance/budget",
          },
          {
            label: effectiveYear !== "ALL" ? `Total Utilized (FY ${effectiveYear})` : "Total Utilized",
            value: fmt(totalUtilized),
            icon: IndianRupee,
            color: "text-green-600 bg-green-50",
            href: "/finance/budget",
          },
          {
            label: "Pending Budget Approvals",
            value: fmtCount(pendingApprovals),
            icon: ClipboardCheck,
            color: "text-orange-600 bg-orange-50",
            href: "/finance/budget-approvals",
          },
          {
            label: "Pending Indents & Clearances",
            value: fmtCount(pendingClearances),
            icon: ShoppingCart,
            color: "text-purple-600 bg-purple-50",
            href: "/finance/indent-approvals",
          },
        ]
          .filter((stat) => !isHidden(stat.href))
          .map((stat) => (
            <Link key={stat.label} href={stat.href}>
              <Card className="hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className={`h-10 w-10 rounded-lg flex items-center justify-center shrink-0 ${stat.color}`}>
                    <stat.icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">{stat.label}</p>
                    <p className="text-xl font-bold">{stat.value}</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
      </div>

      {/* Department-wise budget tracking for the selected Financial Year */}
      <Card>
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-base">
              Department Budgets{effectiveYear !== "ALL" ? ` — FY ${effectiveYear}` : ""}
            </CardTitle>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/finance/budget">Manage Budgets</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {yearBudgets === null ? (
            <p className="text-sm text-muted-foreground py-4">Loading department budgets…</p>
          ) : departmentRows.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">
              No department budgets recorded{effectiveYear !== "ALL" ? ` for FY ${effectiveYear}` : ""}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-4 font-medium">Department</th>
                    <th className="py-2 pr-4 font-medium">Budgets</th>
                    <th className="py-2 pr-4 font-medium">Allocated</th>
                    <th className="py-2 pr-4 font-medium">Utilized</th>
                    <th className="py-2 font-medium">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {departmentRows.map((row) => (
                    <tr key={row.department}>
                      <td className="py-2 pr-4 font-medium">{row.department}</td>
                      <td className="py-2 pr-4 text-muted-foreground">{row.count}</td>
                      <td className="py-2 pr-4 font-medium">{formatCurrency(row.allocated)}</td>
                      <td className="py-2 pr-4">{formatCurrency(row.utilized)}</td>
                      <td className="py-2 font-semibold text-emerald-700">
                        {formatCurrency(row.allocated - row.utilized)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!isHidden("/finance/budget") && (
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/finance/budget">
                  <Wallet className="h-4 w-4 mr-2" />
                  Manage Budgets
                </Link>
              </Button>
            )}
            {!isHidden("/finance/budget-approvals") && (
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/finance/budget-approvals">
                  <ClipboardCheck className="h-4 w-4 mr-2" />
                  Review Budget Approvals
                </Link>
              </Button>
            )}
            {!isHidden("/finance/payments") && (
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/finance/payments">
                  <IndianRupee className="h-4 w-4 mr-2" />
                  Process Payments
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Workflow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">1</span>
              Approve department budgets, then review budget and purchase requests as they arrive.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">2</span>
              Approve, reject or return requests for correction.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">3</span>
              Process payments and record receipts.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">4</span>
              Track all activity in Financial Reports and Audit and Compliance.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
