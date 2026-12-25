"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  Eye,
  RotateCcw,
  Search,
  ShoppingCart,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadButton } from "@/components/shared/LoadButton";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import {
  PURCHASE_CLEARANCE_STATUS_LABELS,
  indentItemsTotal,
  type FinancePurchaseClearance,
  type IndentRequest,
} from "@/types";

type OverviewIndent = IndentRequest & {
  collegeName: string;
  locationId: string;
  locationName: string;
};
type ClearanceRow = FinancePurchaseClearance & {
  id: string;
  status: string;
  collegeName: string;
  locationId: string;
  locationName: string;
};

type StageFilter = "all" | "action" | "finance" | "delivery" | "completed" | "rejected" | "clearance";

const STAGE_LABELS: Record<StageFilter, string> = {
  all: "All Requests",
  action: "Action Needed",
  finance: "With Finance",
  delivery: "In Delivery & GRN",
  completed: "Completed",
  rejected: "Rejected",
  clearance: "Purchase Clearance",
};

const ACTION_STATUSES = new Set([
  "PENDING_PURCHASE_REVIEW",
  "PURCHASE_ACCEPTED",
  "RETURNED_TO_PURCHASE",
  "APPROVED",
  "PO_RETURNED_TO_PURCHASE",
  "PO_APPROVED",
  "GOODS_PURCHASED",
]);

const FINANCE_STATUSES = new Set([
  "PENDING_FINANCE_REVIEW",
  "PO_PENDING_FINANCE",
]);

const DELIVERY_STATUSES = new Set([
  "GATE_PASS_ISSUED",
  "GOODS_RECEIVED",
  "GOODS_INSTALLED",
  "DEMO_COMPLETED",
  "NOT_SATISFIED",
  "AWAITING_GRN",
  "GRN_PENDING_PRINCIPAL",
]);

const REJECTED_STATUSES = new Set([
  "REJECTED_BY_PURCHASE",
  "REJECTED",
]);

const CLEARANCE_STATUS_STYLES: Record<string, string> = {
  PENDING_PURCHASE_REVIEW: "bg-yellow-100 text-yellow-800 border-yellow-200",
  REJECTED_BY_PURCHASE: "bg-red-100 text-red-800 border-red-200",
  RETURNED_TO_HOD: "bg-orange-100 text-orange-800 border-orange-200",
  PENDING_FINANCE_REVIEW: "bg-yellow-100 text-yellow-800 border-yellow-200",
  RETURNED_TO_PURCHASE: "bg-orange-100 text-orange-800 border-orange-200",
  REJECTED: "bg-red-100 text-red-800 border-red-200",
  APPROVED: "bg-green-100 text-green-800 border-green-200",
  GOODS_PURCHASED: "bg-blue-100 text-blue-800 border-blue-200",
  COMPLETED: "bg-emerald-100 text-emerald-800 border-emerald-200",
};

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

export default function PurchaseIndentsPage() {
  const searchParams = useSearchParams();
  const initialStage = (searchParams.get("stage") as StageFilter | null) ?? "all";
  const initialLocation = searchParams.get("locationId") ?? "ALL";
  const initialCollege = searchParams.get("collegeId") ?? "ALL";
  const initialDept = searchParams.get("department") ?? "ALL";
  const initialCategory = searchParams.get("category") ?? "ALL";

  const [requests, setRequests] = useState<OverviewIndent[]>([]);
  const [clearanceRequests, setClearanceRequests] = useState<ClearanceRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  // Unified filters
  const [stage, setStage] = useState<StageFilter>(
    initialStage in STAGE_LABELS ? initialStage : "all"
  );
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState<string>(initialLocation);
  const [collegeFilter, setCollegeFilter] = useState<string>(initialCollege);
  const [departmentFilter, setDepartmentFilter] = useState<string>(initialDept);
  const [categoryFilter, setCategoryFilter] = useState<string>(initialCategory);
  const [urgencyFilter, setUrgencyFilter] = useState<"ALL" | "EMERGENCY" | "NORMAL">("ALL");
  const [sortOrder, setSortOrder] = useState<"LATEST" | "OLDEST">("LATEST");

  useEffect(() => {
    const paramStage = searchParams.get("stage") as StageFilter | null;
    if (paramStage && paramStage in STAGE_LABELS) setStage(paramStage);
  }, [searchParams]);

  const load = useCallback(() => {
    setIsLoading(true);
    fetch("/api/purchase/indents/overview")
      .then((r) => r.json() as Promise<{ indents: OverviewIndent[]; clearances: ClearanceRow[] }>)
      .then((d) => {
        setRequests(d.indents ?? []);
        setClearanceRequests(d.clearances ?? []);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load indent requests" }))
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const locations = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of requests) {
      if (r.locationId) map.set(r.locationId, r.locationName || r.locationId);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [requests]);

  const colleges = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of requests) {
      if (locationFilter !== "ALL" && r.locationId !== locationFilter) continue;
      if (r.collegeId) map.set(r.collegeId, r.collegeName || r.collegeId);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [requests, locationFilter]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const r of requests) {
      if (locationFilter !== "ALL" && r.locationId !== locationFilter) continue;
      if (collegeFilter !== "ALL" && r.collegeId !== collegeFilter) continue;
      if (r.department) set.add(r.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [requests, locationFilter, collegeFilter]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of requests) {
      if (r.category) set.add(r.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [requests]);

  const stageCounts = useMemo(
    () => ({
      all: requests.length,
      action: requests.filter((r) => ACTION_STATUSES.has(r.status)).length,
      finance: requests.filter((r) => FINANCE_STATUSES.has(r.status)).length,
      delivery: requests.filter((r) => DELIVERY_STATUSES.has(r.status)).length,
      completed: requests.filter((r) => r.status === "COMPLETED").length,
      rejected: requests.filter((r) => REJECTED_STATUSES.has(r.status)).length,
      clearance: clearanceRequests.length,
    }),
    [requests, clearanceRequests.length]
  );

  const filteredClearances = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clearanceRequests.filter((c) => {
      if (locationFilter !== "ALL" && c.locationId !== locationFilter) return false;
      if (collegeFilter !== "ALL" && c.collegeId !== collegeFilter) return false;
      if (departmentFilter !== "ALL" && c.department !== departmentFilter) return false;
      if (urgencyFilter === "EMERGENCY" && !c.isEmergency) return false;
      if (urgencyFilter === "NORMAL" && c.isEmergency) return false;
      if (q) {
        const hay = `${c.items} ${c.collegeName} ${c.department} ${c.hodName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) =>
      sortOrder === "LATEST"
        ? toMillis(b.createdAt) - toMillis(a.createdAt)
        : toMillis(a.createdAt) - toMillis(b.createdAt)
    );
  }, [
    clearanceRequests,
    locationFilter,
    collegeFilter,
    departmentFilter,
    urgencyFilter,
    search,
    sortOrder,
  ]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = requests.filter((r) => {
      if (stage === "action" && !ACTION_STATUSES.has(r.status)) return false;
      if (stage === "finance" && !FINANCE_STATUSES.has(r.status)) return false;
      if (stage === "delivery" && !DELIVERY_STATUSES.has(r.status)) return false;
      if (stage === "completed" && r.status !== "COMPLETED") return false;
      if (stage === "rejected" && !REJECTED_STATUSES.has(r.status)) return false;
      if (locationFilter !== "ALL" && r.locationId !== locationFilter) return false;
      if (collegeFilter !== "ALL" && r.collegeId !== collegeFilter) return false;
      if (departmentFilter !== "ALL" && r.department !== departmentFilter) return false;
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (urgencyFilter === "EMERGENCY" && !r.isEmergency) return false;
      if (urgencyFilter === "NORMAL" && r.isEmergency) return false;
      if (q) {
        const hay = `${r.title} ${r.collegeName} ${r.department} ${r.category} ${r.hodName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) =>
      sortOrder === "LATEST"
        ? toMillis(b.createdAt) - toMillis(a.createdAt)
        : toMillis(a.createdAt) - toMillis(b.createdAt)
    );
  }, [
    requests,
    stage,
    locationFilter,
    collegeFilter,
    departmentFilter,
    categoryFilter,
    urgencyFilter,
    search,
    sortOrder,
  ]);

  const groupedByDept = useMemo(() => {
    const grouped: Record<string, OverviewIndent[]> = {};
    for (const r of filteredRequests) {
      (grouped[r.department] ??= []).push(r);
    }
    return {
      grouped,
      departments: Object.keys(grouped).sort((a, b) => a.localeCompare(b)),
    };
  }, [filteredRequests]);

  const hasActiveFilters =
    stage !== "all" ||
    search.trim() !== "" ||
    locationFilter !== "ALL" ||
    collegeFilter !== "ALL" ||
    departmentFilter !== "ALL" ||
    categoryFilter !== "ALL" ||
    urgencyFilter !== "ALL" ||
    sortOrder !== "LATEST";

  function resetFilters() {
    setStage("all");
    setSearch("");
    setLocationFilter("ALL");
    setCollegeFilter("ALL");
    setDepartmentFilter("ALL");
    setCategoryFilter("ALL");
    setUrgencyFilter("ALL");
    setSortOrder("LATEST");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Indent Requests"
        description="Review, filter, and manage all Goods indents across locations, colleges, departments, categories, and stages."
        actions={
          <LoadButton
            dirty={false}
            loading={isLoading}
            onClick={() => setRefreshKey((k) => k + 1)}
          />
        }
      />

      {/* Stage tabs */}
      <div className="flex flex-wrap gap-2">
        {(Object.keys(STAGE_LABELS) as StageFilter[]).map((key) => {
          const isActive = stage === key;
          return (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={isActive ? "default" : "outline"}
              onClick={() => setStage(key)}
            >
              {STAGE_LABELS[key]} ({stageCounts[key]})
            </Button>
          );
        })}
      </div>

      {/* Unified filters */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, dept, college, HOD..."
                className="pl-9"
              />
            </div>

            <Select
              value={locationFilter}
              onValueChange={(v) => {
                setLocationFilter(v);
                setCollegeFilter("ALL");
                setDepartmentFilter("ALL");
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Locations" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Locations</SelectItem>
                {locations.map(([id, name]) => (
                  <SelectItem key={id} value={id}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={collegeFilter}
              onValueChange={(v) => {
                setCollegeFilter(v);
                setDepartmentFilter("ALL");
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Colleges" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Colleges</SelectItem>
                {colleges.map(([id, name]) => (
                  <SelectItem key={id} value={id}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Departments</SelectItem>
                {departments.map((d) => (
                  <SelectItem key={d} value={d}>{d}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Categories</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={urgencyFilter}
              onValueChange={(v) => setUrgencyFilter(v as "ALL" | "EMERGENCY" | "NORMAL")}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Priorities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Indents (Normal + Emergency)</SelectItem>
                <SelectItem value="NORMAL">Normal Budget Only</SelectItem>
                <SelectItem value="EMERGENCY">Emergency Budget Only</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={sortOrder}
              onValueChange={(v) => setSortOrder(v as "LATEST" | "OLDEST")}
            >
              <SelectTrigger>
                <SelectValue placeholder="Sort Order" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="LATEST">Latest First</SelectItem>
                <SelectItem value="OLDEST">Oldest First</SelectItem>
              </SelectContent>
            </Select>

            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                onClick={resetFilters}
                className="justify-center"
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Reset Filters
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Purchase clearance requests — dedicated tab or non-empty under All */}
      {!isLoading && (stage === "clearance" || (stage === "all" && filteredClearances.length > 0)) && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold">Purchase Clearance Requests ({filteredClearances.length})</h2>
          {filteredClearances.length === 0 ? (
            <EmptyState
              title="No purchase clearance requests"
              description="Requests raised under HOD Purchase Clearance will appear here."
              icon={<ShoppingCart className="h-8 w-8" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredClearances.map((item) => (
                <Link key={item.id} href={`/purchase/clearance/${item.id}`}>
                  <Card className="hover:shadow-md hover:border-primary/40 transition-all cursor-pointer h-full">
                    <CardContent className="p-4 flex flex-col justify-between h-full space-y-3">
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-sm">{item.department}</span>
                          <Badge variant="outline" className={cn("text-xs", CLEARANCE_STATUS_STYLES[item.status])}>
                            {PURCHASE_CLEARANCE_STATUS_LABELS[item.status as keyof typeof PURCHASE_CLEARANCE_STATUS_LABELS] ?? item.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">{item.items}</p>
                        <p className="text-xs text-muted-foreground">{item.collegeName} · Raised by {item.hodName} on {formatDate(item.createdAt)}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t">
                        <span className="text-sm font-semibold">{formatCurrency(item.estimatedAmount)}</span>
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs">
                          <Eye className="h-3.5 w-3.5 mr-1" />
                          Details
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {isLoading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-36 rounded-xl border bg-muted/30 animate-pulse" />
          ))}
        </div>
      )}

      {!isLoading && stage !== "clearance" && filteredRequests.length === 0 && (
        <EmptyState
          title="No matching indent requests"
          description={
            hasActiveFilters
              ? "No indents match your selected filters. Try clearing one or more filters."
              : "Goods indents forwarded by Principals / Management will appear here."
          }
          icon={<ShoppingCart className="h-8 w-8" />}
        />
      )}

      {!isLoading && stage !== "clearance" && groupedByDept.departments.length > 0 && (
        <div className="space-y-8">
          {groupedByDept.departments.map((dept) => {
            const list = groupedByDept.grouped[dept];
            return (
              <div key={dept} className="space-y-3">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-base font-semibold">{dept}</h2>
                  <span className="text-xs text-muted-foreground">({list.length})</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {list.map((item) => {
                    const displayAmount = item.purchaseOrder?.netWorth ?? indentItemsTotal(item.items);
                    return (
                      <Link
                        key={item.id}
                        href={`/purchase/indents/${item.id}?collegeId=${encodeURIComponent(item.collegeId)}`}
                      >
                        <Card
                          className={cn(
                            "hover:shadow-md hover:border-primary/40 transition-all cursor-pointer h-full",
                            item.isEmergency && "border-red-300 bg-red-50/20"
                          )}
                        >
                          <CardContent className="p-4 flex flex-col justify-between h-full space-y-3">
                            <div className="space-y-2">
                              {item.isEmergency && (
                                <div>
                                  <EmergencyIndentBadge isEmergency />
                                </div>
                              )}
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-sm">{item.title}</span>
                                <IndentStatusBadge status={item.status} />
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {item.collegeName}
                                {item.locationName ? ` (${item.locationName})` : ""} · {item.category}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Raised by {item.hodName} on {formatDate(item.createdAt)}
                              </p>

                              {!!item.gatePassNumber && (
                                <div className="flex flex-wrap gap-1 pt-1">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px]",
                                      item.receivedAt
                                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {item.receivedAt ? "✓ Received" : "Pending: Received"}
                                  </Badge>
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px]",
                                      item.installedAt
                                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {item.installedAt ? "✓ Installed" : "Pending: Installed"}
                                  </Badge>
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px]",
                                      item.status === "COMPLETED"
                                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {item.status === "COMPLETED" ? "✓ Completed" : "Pending: GRN"}
                                  </Badge>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t">
                              <span className="text-sm font-semibold">
                                {formatCurrency(displayAmount)}
                              </span>
                              <Button type="button" size="sm" variant="outline" className="h-7 text-xs">
                                <Eye className="h-3.5 w-3.5 mr-1" />
                                Details
                              </Button>
                            </div>
                          </CardContent>
                        </Card>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
