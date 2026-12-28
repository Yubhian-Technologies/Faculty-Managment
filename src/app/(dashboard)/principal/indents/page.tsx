"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, RotateCcw, ShoppingCart } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { EmergencyIndentBadge } from "@/components/shared/indent/EmergencyIndentBanner";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  INDENT_STATUS_LABELS,
  indentItemsTotal,
  type IndentRequest,
  type IndentStatus,
} from "@/types";

function isPrincipalActionRequired(r: IndentRequest): boolean {
  return (
    r.status === "PENDING_PRINCIPAL_VERIFICATION" ||
    r.status === "RETURNED_TO_PRINCIPAL" ||
    r.status === "GRN_PENDING_PRINCIPAL"
  );
}

export default function PrincipalIndentsPage() {
  const router = useRouter();
  const [requests, setRequests] = useState<IndentRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState<"ALL" | "ACTION" | "NOT_SATISFIED" | "COMPLETED">("ALL");
  const [departmentFilter, setDepartmentFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [urgencyFilter, setUrgencyFilter] = useState<"ALL" | "EMERGENCY" | "NORMAL">("ALL");

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/indent-requests");
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { requests: IndentRequest[] };
      setRequests(data.requests ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load indents" });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const actionRequired = useMemo(() => requests.filter(isPrincipalActionRequired), [requests]);
  const notSatisfied = useMemo(() => requests.filter((r) => r.status === "NOT_SATISFIED"), [requests]);
  const completed = useMemo(() => requests.filter((r) => r.status === "COMPLETED"), [requests]);

  const departments = useMemo(
    () => Array.from(new Set(requests.map((r) => r.department).filter(Boolean))).sort(),
    [requests]
  );

  const availableStatuses = useMemo(
    () => Array.from(new Set(requests.map((r) => r.status))) as IndentStatus[],
    [requests]
  );

  const displayed = useMemo(() => {
    return requests.filter((r) => {
      if (filter === "ACTION" && !isPrincipalActionRequired(r)) return false;
      if (filter === "NOT_SATISFIED" && r.status !== "NOT_SATISFIED") return false;
      if (filter === "COMPLETED" && r.status !== "COMPLETED") return false;
      if (departmentFilter !== "ALL" && r.department !== departmentFilter) return false;
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (typeFilter !== "ALL" && r.requestType !== typeFilter) return false;
      if (urgencyFilter === "EMERGENCY" && !r.isEmergency) return false;
      if (urgencyFilter === "NORMAL" && r.isEmergency) return false;
      return true;
    });
  }, [filter, departmentFilter, statusFilter, typeFilter, urgencyFilter, requests]);

  const hasFilters =
    filter !== "ALL" ||
    departmentFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    typeFilter !== "ALL" ||
    urgencyFilter !== "ALL";

  function resetFilters() {
    setFilter("ALL");
    setDepartmentFilter("ALL");
    setStatusFilter("ALL");
    setTypeFilter("ALL");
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
    {
      key: "hodName",
      header: "Raised By",
      hideOnMobile: true,
      render: (row) => <span className="text-muted-foreground">{row.hodName}</span>,
    },
    {
      key: "amount",
      header: "Est. Amount",
      render: (row) => formatCurrency(indentItemsTotal(row.items)),
    },
    {
      key: "createdAt",
      header: "Submitted",
      hideOnMobile: true,
      render: (row) => formatDate(row.createdAt),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <IndentStatusBadge status={row.status} />,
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
            router.push(`/principal/indents/${row.id}`);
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
        title="Indent Verification & Tracking"
        description="Review department Goods & Non-Goods indents, fix returned requests, accept GRNs, and monitor delivery status."
      />

      {!isLoading && requests.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Awaiting Your Action</p>
              <p className="text-2xl font-bold mt-1 text-amber-600">{actionRequired.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Not Satisfied (Pending)</p>
              <p className="text-2xl font-bold mt-1 text-rose-600">{notSatisfied.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Completed</p>
              <p className="text-2xl font-bold mt-1 text-emerald-600">{completed.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Total Indents</p>
              <p className="text-2xl font-bold mt-1">{requests.length}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {!isLoading && requests.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={filter === "ALL" ? "default" : "outline"} onClick={() => setFilter("ALL")}>
            All ({requests.length})
          </Button>
          <Button size="sm" variant={filter === "ACTION" ? "default" : "outline"} onClick={() => setFilter("ACTION")}>
            Action Needed ({actionRequired.length})
          </Button>
          <Button size="sm" variant={filter === "NOT_SATISFIED" ? "default" : "outline"} onClick={() => setFilter("NOT_SATISFIED")}>
            Not Satisfied ({notSatisfied.length})
          </Button>
          <Button size="sm" variant={filter === "COMPLETED" ? "default" : "outline"} onClick={() => setFilter("COMPLETED")}>
            Completed ({completed.length})
          </Button>
        </div>
      )}

      {isLoading ? (
        <TableSkeleton />
      ) : requests.length === 0 ? (
        <EmptyState
          title="No indents in this view"
          description="Department indents raised by HODs will appear here for verification and tracking."
          icon={<ShoppingCart className="h-8 w-8" />}
        />
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Department Indent Requests</CardTitle>
          </CardHeader>
          <CardContent>
            <DataTable
              paginate
              data={displayed as (IndentRequest & Record<string, unknown>)[]}
              columns={columns}
              isLoading={isLoading}
              searchPlaceholder="Search by title, department, HOD..."
              searchKeys={["title", "department", "hodName"]}
              emptyTitle="No indents match the selected filters"
              emptyDescription="Try clearing or adjusting one of the filters above."
              keyExtractor={(row) => row.id}
              onRowClick={(row) => router.push(`/principal/indents/${row.id}`)}
              filterComponent={
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                    <SelectTrigger className="w-[180px] h-9 text-xs">
                      <SelectValue placeholder="All Departments" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Departments</SelectItem>
                      {departments.map((dept) => (
                        <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={typeFilter} onValueChange={setTypeFilter}>
                    <SelectTrigger className="w-[130px] h-9 text-xs">
                      <SelectValue placeholder="All Types" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Types</SelectItem>
                      <SelectItem value="GOODS">Goods</SelectItem>
                      <SelectItem value="NON_GOODS">Non-Goods</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[190px] h-9 text-xs">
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
                    <SelectTrigger className="w-[155px] h-9 text-xs">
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
      )}
    </div>
  );
}
