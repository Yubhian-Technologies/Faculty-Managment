"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Eye, ShoppingCart } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { EmergencyIndentBadge } from "@/components/shared/indent/EmergencyIndentBanner";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  indentItemsTotal,
  type IndentRequest,
} from "@/types";

function isPrincipalActionRequired(r: IndentRequest): boolean {
  return (
    r.status === "PENDING_PRINCIPAL_VERIFICATION" ||
    r.status === "RETURNED_TO_PRINCIPAL" ||
    r.status === "GRN_PENDING_PRINCIPAL"
  );
}

export default function PrincipalIndentsPage() {
  const [requests, setRequests] = useState<IndentRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState<"ALL" | "ACTION" | "NOT_SATISFIED" | "COMPLETED">("ALL");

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

  const actionRequired = requests.filter(isPrincipalActionRequired);
  const notSatisfied = requests.filter((r) => r.status === "NOT_SATISFIED");
  const completed = requests.filter((r) => r.status === "COMPLETED");

  const displayed =
    filter === "ACTION"
      ? actionRequired
      : filter === "NOT_SATISFIED"
        ? notSatisfied
        : filter === "COMPLETED"
          ? completed
          : requests;

  const departments = Array.from(new Set(displayed.map((r) => r.department))).sort();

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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : displayed.length === 0 ? (
        <EmptyState
          title="No indents in this view"
          description="Department indents raised by HODs will appear here for verification and tracking."
          icon={<ShoppingCart className="h-8 w-8" />}
        />
      ) : (
        <div className="space-y-8">
          {departments.map((dept) => {
            const list = displayed.filter((r) => r.department === dept);
            return (
              <div key={dept} className="space-y-3">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-base font-semibold">{dept}</h2>
                  <span className="text-xs text-muted-foreground">({list.length})</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {list.map((item) => (
                    <Link key={item.id} href={`/principal/indents/${item.id}`}>
                      <Card
                        className={`hover:shadow-md transition-shadow cursor-pointer h-full ${
                          item.isEmergency ? "border-red-300 bg-red-50/20" : ""
                        }`}
                      >
                        <CardContent className="p-4 space-y-2">
                          {item.isEmergency && (
                            <div>
                              <EmergencyIndentBadge isEmergency />
                            </div>
                          )}
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-sm">{item.title}</span>
                            <IndentStatusBadge status={item.status} />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="text-xs">
                              {INDENT_REQUEST_TYPE_LABELS[item.requestType]}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {item.hodName} · {formatDate(item.createdAt)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <p className="text-sm font-medium">{formatCurrency(indentItemsTotal(item.items))}</p>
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
