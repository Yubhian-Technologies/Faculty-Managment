"use client";

import { useMemo, useState } from "react";
import { Eye, Pencil, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  budgetRequestTotal,
  BUDGET_REQUEST_STATUS_LABELS,
  type BudgetRequest,
  type BudgetRequestStatus,
} from "@/types";

interface BudgetRequestsTableProps {
  requests: BudgetRequest[];
  isLoading: boolean;
  onEditRequest: (request: BudgetRequest) => void;
  onViewRequest: (request: BudgetRequest) => void;
}

export function BudgetRequestsTable({ requests, isLoading, onEditRequest, onViewRequest }: BudgetRequestsTableProps) {
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [yearFilter, setYearFilter] = useState<string>("ALL");

  const availableStatuses = useMemo(
    () => Array.from(new Set(requests.map((r) => r.status))) as BudgetRequestStatus[],
    [requests]
  );

  const years = useMemo(
    () => Array.from(new Set(requests.map((r) => r.academicYear).filter(Boolean))).sort().reverse(),
    [requests]
  );

  const filtered = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== "All" && statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (yearFilter !== "All" && yearFilter !== "ALL" && r.academicYear !== yearFilter) return false;
      return true;
    });
  }, [requests, statusFilter, yearFilter]);

  const hasFilters = statusFilter !== "ALL" || yearFilter !== "ALL";

  const columns: Column<BudgetRequest & Record<string, unknown>>[] = [
    { key: "title", header: "Title" },
    { key: "academicYear", header: "Academic Year", hideOnMobile: true },
    { key: "amount", header: "Amount", render: (row) => formatCurrency(budgetRequestTotal(row)) },
    { key: "createdAt", header: "Submitted", hideOnMobile: true, render: (row) => formatDate(row.createdAt) },
    { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status} /> },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-2">
          {(row.status === "RETURNED_TO_HOD" || row.status === "PENDING_SUBMISSION") && (
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                onEditRequest(row);
              }}
            >
              <Pencil className="h-3.5 w-3.5 mr-1" />
              {row.status === "PENDING_SUBMISSION" ? "Fill & Submit" : "Edit & Resubmit"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              onViewRequest(row);
            }}
          >
            <Eye className="h-3.5 w-3.5 mr-1" />
            Details
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">My Budget Requests</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable
          paginate
          data={filtered as (BudgetRequest & Record<string, unknown>)[]}
          columns={columns}
          isLoading={isLoading}
          searchPlaceholder="Search by title, academic year..."
          searchKeys={["title", "academicYear"]}
          emptyArt="budget"
          emptyTitle={hasFilters ? "No budget requests match filters" : "No budget requests yet"}
          emptyDescription={hasFilters ? "Try resetting the status or year filter." : "Requests you submit will appear here with their approval status."}
          keyExtractor={(row) => row.id}
          onRowClick={onViewRequest}
          filterComponent={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={yearFilter} onValueChange={setYearFilter}>
                <SelectTrigger aria-label="Academic Year" className="w-[150px] h-9 text-xs">
                  <SelectValue placeholder="All Years" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Years</SelectItem>
                  {years.map((y) => (
                    <SelectItem key={y} value={y}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger aria-label="Status" className="w-[200px] h-9 text-xs">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  {availableStatuses.map((s) => (
                    <SelectItem key={s} value={s}>{BUDGET_REQUEST_STATUS_LABELS[s] ?? s}</SelectItem>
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
                    setStatusFilter("ALL");
                    setYearFilter("ALL");
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" />
                  Reset
                </Button>
              )}
            </div>
          }
        />
      </CardContent>
    </Card>
  );
}
