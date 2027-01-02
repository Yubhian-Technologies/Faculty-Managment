"use client";

import { useMemo, useState } from "react";
import { Eye, Pencil, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { EmergencyIndentBadge } from "@/components/shared/indent/EmergencyIndentBanner";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  indentItemsTotal,
  INDENT_REQUEST_TYPE_LABELS,
  INDENT_STATUS_LABELS,
  type IndentRequest,
  type IndentStatus,
} from "@/types";

interface IndentRequestsTableProps {
  requests: IndentRequest[];
  isLoading: boolean;
  onEditRequest: (request: IndentRequest) => void;
  onViewRequest: (request: IndentRequest) => void;
}

export function IndentRequestsTable({ requests, isLoading, onEditRequest, onViewRequest }: IndentRequestsTableProps) {
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [urgencyFilter, setUrgencyFilter] = useState<"ALL" | "EMERGENCY" | "NORMAL">("ALL");

  const availableStatuses = useMemo(
    () => Array.from(new Set(requests.map((r) => r.status))) as IndentStatus[],
    [requests]
  );

  const categories = useMemo(
    () => Array.from(new Set(requests.map((r) => r.category).filter(Boolean))).sort(),
    [requests]
  );

  const filtered = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (typeFilter !== "ALL" && r.requestType !== typeFilter) return false;
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (urgencyFilter === "EMERGENCY" && !r.isEmergency) return false;
      if (urgencyFilter === "NORMAL" && r.isEmergency) return false;
      return true;
    });
  }, [requests, statusFilter, typeFilter, categoryFilter, urgencyFilter]);

  const hasFilters =
    statusFilter !== "ALL" || typeFilter !== "ALL" || categoryFilter !== "ALL" || urgencyFilter !== "ALL";

  function resetFilters() {
    setStatusFilter("ALL");
    setTypeFilter("ALL");
    setCategoryFilter("ALL");
    setUrgencyFilter("ALL");
  }

  const columns: Column<IndentRequest & Record<string, unknown>>[] = [
    {
      key: "title",
      header: "Title",
      render: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.title}</span>
          <EmergencyIndentBadge isEmergency={row.isEmergency} />
        </div>
      ),
    },
    { key: "department", header: "Department", hideOnMobile: true },
    {
      key: "requestType",
      header: "Type",
      hideOnMobile: true,
      render: (row) =>
        row.requestType ? (
          <Badge variant="outline" className="text-xs">
            {INDENT_REQUEST_TYPE_LABELS[row.requestType]}
          </Badge>
        ) : null,
    },
    { key: "amount", header: "Est. Amount", render: (row) => formatCurrency(indentItemsTotal(row.items)) },
    { key: "createdAt", header: "Submitted", hideOnMobile: true, render: (row) => formatDate(row.createdAt) },
    { key: "status", header: "Status", render: (row) => <IndentStatusBadge status={row.status} /> },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
          {row.status === "RETURNED_TO_HOD" && (
            <Button
              size="sm"
              variant="outline"
              className="whitespace-nowrap"
              onClick={(e) => {
                e.stopPropagation();
                onEditRequest(row);
              }}
            >
              <Pencil className="h-3.5 w-3.5 mr-1" />
              Edit &amp; Resubmit
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="whitespace-nowrap"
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
        <CardTitle className="text-base">My Indent Requests</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable
          paginate
          data={filtered as (IndentRequest & Record<string, unknown>)[]}
          columns={columns}
          isLoading={isLoading}
          searchPlaceholder="Search by title, category..."
          searchKeys={["title", "category", "department"]}
          emptyTitle="No matching indent requests"
          emptyDescription={hasFilters ? "Try adjusting or resetting your filters." : "Indents you raise will appear here with their approval status."}
          keyExtractor={(row) => row.id}
          onRowClick={onViewRequest}
          filterComponent={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-[130px] h-9 text-xs" aria-label="Type">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Types</SelectItem>
                  <SelectItem value="GOODS">Goods</SelectItem>
                  <SelectItem value="NON_GOODS">Non-Goods</SelectItem>
                </SelectContent>
              </Select>
              {categories.length > 1 && (
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="w-[165px] h-9 text-xs" aria-label="Category">
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Categories</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[190px] h-9 text-xs" aria-label="Status">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  {availableStatuses.map((s) => (
                    <SelectItem key={s} value={s}>{INDENT_STATUS_LABELS[s] ?? s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={urgencyFilter}
                onValueChange={(v) => setUrgencyFilter(v as "ALL" | "EMERGENCY" | "NORMAL")}
              >
                <SelectTrigger className="w-[155px] h-9 text-xs" aria-label="Mode">
                  <SelectValue placeholder="All Modes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Normal + Emergency</SelectItem>
                  <SelectItem value="NORMAL">Normal Budget</SelectItem>
                  <SelectItem value="EMERGENCY">Emergency Only</SelectItem>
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
        />
      </CardContent>
    </Card>
  );
}
