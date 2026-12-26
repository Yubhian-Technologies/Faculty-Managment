"use client";

import { useMemo, useState } from "react";
import { Eye, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable } from "@/components/shared/DataTable";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { budgetUnitTypeForRequest } from "@/lib/budget/budgetUnits";
import { budgetRequestTotal, BUDGET_REQUEST_STATUS_LABELS, type BudgetRequest, type BudgetRequestStatus } from "@/types";

const STATUS_OPTIONS: readonly (BudgetRequestStatus | "All")[] = [
  "All",
  "PENDING_SUBMISSION",
  "PENDING_PRINCIPAL_VERIFICATION",
  "PRINCIPAL_ACCEPTED",
  "RETURNED_TO_HOD",
  "L1_FROZEN",
  "PRINCIPAL_REJECTED",
  "FINANCE_APPROVED",
  "FINANCE_REJECTED",
  "PENDING_MANAGEMENT_APPROVAL",
  "RETURNED_TO_PRINCIPAL",
  "MANAGEMENT_REJECTED",
];

interface BudgetRequestsListProps {
  requests: BudgetRequest[];
  isLoading: boolean;
  onSelectRequest: (request: BudgetRequest) => void;
}

export function BudgetRequestsList({ requests, isLoading, onSelectRequest }: BudgetRequestsListProps) {
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [departmentFilter, setDepartmentFilter] = useState<string>("All");
  const [yearFilter, setYearFilter] = useState<string>("All");
  const [modeFilter, setModeFilter] = useState<"All" | "Normal" | "Emergency">("All");

  const departments = useMemo(
    () => Array.from(new Set(requests.map((r) => r.department).filter(Boolean))).sort(),
    [requests]
  );

  const years = useMemo(
    () => Array.from(new Set(requests.map((r) => r.academicYear).filter(Boolean))).sort().reverse(),
    [requests]
  );

  const filtered = requests.filter((r) => {
    if (statusFilter !== "All" && r.status !== statusFilter) return false;
    if (departmentFilter !== "All" && r.department !== departmentFilter) return false;
    if (yearFilter !== "All" && r.academicYear !== yearFilter) return false;
    if (modeFilter === "Emergency" && !r.isEmergency) return false;
    if (modeFilter === "Normal" && r.isEmergency) return false;
    return true;
  });

  const hasFilters =
    statusFilter !== "All" || departmentFilter !== "All" || yearFilter !== "All" || modeFilter !== "All";

  function resetFilters() {
    setStatusFilter("All");
    setDepartmentFilter("All");
    setYearFilter("All");
    setModeFilter("All");
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">All Budget Requests</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable<Record<string, unknown>>
          paginate
          data={filtered as unknown as Record<string, unknown>[]}
          isLoading={isLoading}
          keyExtractor={(row) => row.id as string}
          searchPlaceholder="Search by department, title..."
          searchKeys={["department", "hodName", "title", "academicYear"]}
          emptyTitle="No budget requests found"
          emptyDescription="Try adjusting your search or filters."
          onRowClick={(row) => onSelectRequest(row as unknown as BudgetRequest)}
          filterComponent={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-44 h-9 text-xs">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>{s === "All" ? "All Statuses" : BUDGET_REQUEST_STATUS_LABELS[s]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                <SelectTrigger className="w-44 h-9 text-xs">
                  <SelectValue placeholder="Department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Departments</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={yearFilter} onValueChange={setYearFilter}>
                <SelectTrigger className="w-36 h-9 text-xs">
                  <SelectValue placeholder="Academic Year" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Years</SelectItem>
                  {years.map((y) => (
                    <SelectItem key={y} value={y}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={modeFilter} onValueChange={(v) => setModeFilter(v as "All" | "Normal" | "Emergency")}>
                <SelectTrigger className="w-36 h-9 text-xs">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Requests</SelectItem>
                  <SelectItem value="Normal">Normal Budget</SelectItem>
                  <SelectItem value="Emergency">Emergency Only</SelectItem>
                </SelectContent>
              </Select>
              {hasFilters && (
                <Button type="button" size="sm" variant="ghost" className="h-9 text-xs" onClick={resetFilters}>
                  <RotateCcw className="h-3.5 w-3.5 mr-1" />
                  Reset
                </Button>
              )}
            </div>
          }
          columns={[
            {
              key: "department",
              header: "Department / Unit",
              render: (row) => {
                const req = row as unknown as BudgetRequest;
                const isOffice = budgetUnitTypeForRequest(req) === "OFFICE_UNIT";
                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{req.department}</span>
                    {isOffice && (
                      <Badge variant="outline" className="text-[10px] bg-violet-50 text-violet-800 border-violet-200">
                        Office / Cell
                      </Badge>
                    )}
                  </div>
                );
              },
            },
            { key: "hodName", header: "Requested By", hideOnMobile: true },
            { key: "academicYear", header: "Academic Year", hideOnMobile: true },
            {
              key: "title",
              header: "Title",
              render: (row) => {
                const req = row as unknown as BudgetRequest;
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{req.title}</span>
                    {req.isEmergency && (
                      <Badge variant="destructive" className="text-[10px]">
                        Emergency
                      </Badge>
                    )}
                  </div>
                );
              },
            },
            {
              key: "amount",
              header: "Amount",
              render: (row) => formatCurrency(budgetRequestTotal(row as unknown as BudgetRequest)),
            },
            {
              key: "createdAt",
              header: "Submitted",
              hideOnMobile: true,
              render: (row) => formatDate((row as unknown as BudgetRequest).createdAt),
            },
            {
              key: "status",
              header: "Status",
              render: (row) => <StatusBadge status={(row as unknown as BudgetRequest).status} />,
            },
            {
              key: "actions",
              header: "",
              className: "text-right",
              render: (row) => (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectRequest(row as unknown as BudgetRequest);
                  }}
                >
                  <Eye className="h-3.5 w-3.5 mr-1" />
                  Details
                </Button>
              ),
            },
          ]}
        />
      </CardContent>
    </Card>
  );
}
