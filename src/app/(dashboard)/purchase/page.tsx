"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { EmergencyIndentBadge } from "@/components/shared/indent/EmergencyIndentBanner";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { formatCurrency, formatDate } from "@/lib/utils";
import { indentItemsTotal, type IndentRequest } from "@/types";

type DashboardIndent = IndentRequest & {
  collegeName?: string;
  locationName?: string;
};

const PURCHASE_ACTION_STATUSES = new Set([
  "PENDING_PURCHASE_REVIEW",
  "PURCHASE_ACCEPTED",
  "RETURNED_TO_PURCHASE",
  "APPROVED",
  "PO_RETURNED_TO_PURCHASE",
  "PO_APPROVED",
  "GOODS_PURCHASED",
]);

const FINANCE_QUEUE_STATUSES = new Set([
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

export default function PurchaseDashboard() {
  const user = useAuthStore((s) => s.user);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) =>
    !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);

  const [requests, setRequests] = useState<DashboardIndent[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch("/api/purchase/indents/overview")
      .then((r) => r.json() as Promise<{ indents: DashboardIndent[] }>)
      .then((d) => setRequests(d.indents ?? []))
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  const stats = useMemo(() => {
    const actionNeeded = requests.filter((r) => PURCHASE_ACTION_STATUSES.has(r.status));
    const withFinance = requests.filter((r) => FINANCE_QUEUE_STATUSES.has(r.status));
    const inDelivery = requests.filter((r) => DELIVERY_STATUSES.has(r.status));
    const completed = requests.filter((r) => r.status === "COMPLETED");
    return { actionNeeded, withFinance, inDelivery, completed };
  }, [requests]);

  const fmt = (n: number) => (isLoading ? "…" : String(n));

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user?.name ?? "Purchase"}`}
        description="Verify indents, source vendor quotations, prepare Purchase Orders, issue Gate Passes, and monitor completion."
      />

      {!isHidden("/purchase/indents") && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            {
              label: "Action Needed",
              value: fmt(stats.actionNeeded.length),
              href: "/purchase/indents?stage=action",
              icon: Clock,
              color: "text-amber-600 bg-amber-50",
            },
            {
              label: "With Finance",
              value: fmt(stats.withFinance.length),
              href: "/purchase/indents?stage=finance",
              icon: FileText,
              color: "text-purple-600 bg-purple-50",
            },
            {
              label: "In Delivery & GRN",
              value: fmt(stats.inDelivery.length),
              href: "/purchase/indents?stage=delivery",
              icon: Truck,
              color: "text-sky-600 bg-sky-50",
            },
            {
              label: "Completed Orders",
              value: fmt(stats.completed.length),
              href: "/purchase/indents?stage=completed",
              icon: CheckCircle2,
              color: "text-emerald-600 bg-emerald-50",
            },
          ].map((stat) => (
            <Link key={stat.label} href={stat.href}>
              <Card className="hover:shadow-md hover:border-primary/40 transition-all cursor-pointer h-full">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className={`h-10 w-10 rounded-lg flex items-center justify-center shrink-0 ${stat.color}`}>
                    <stat.icon className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{stat.label}</p>
                    <p className="text-xl font-bold">{stat.value}</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {!isHidden("/purchase/indents") && (
        <Card>
          <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Awaiting Purchase Dept Action</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Indents waiting for verification, vendor quotations, Purchase Order, receipt upload, or Gate Pass.
              </p>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link href="/purchase/indents?stage=action">View All ({stats.actionNeeded.length})</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <p className="text-sm text-muted-foreground py-4">Loading queue...</p>
            ) : stats.actionNeeded.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4">
                No indents currently waiting on Purchase Department action.
              </p>
            ) : (
              <div className="divide-y">
                {stats.actionNeeded.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm">{item.title}</span>
                        <EmergencyIndentBadge isEmergency={item.isEmergency} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.collegeName ? `${item.collegeName} · ` : ""}
                        {item.department} · Raised by {item.hodName} on {formatDate(item.createdAt)} ·{" "}
                        <span className="font-medium text-foreground">
                          {formatCurrency(item.purchaseOrder?.netWorth ?? indentItemsTotal(item.items))}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <IndentStatusBadge status={item.status} />
                      <Button size="sm" variant="outline" className="h-7 text-xs" asChild>
                        <Link
                          href={`/purchase/indents/${item.id}?collegeId=${encodeURIComponent(item.collegeId)}`}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" />
                          Details
                        </Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {!isHidden("/purchase/indents") && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Quick Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/purchase/indents?stage=action">
                  <Clock className="h-4 w-4 mr-2 text-amber-600" />
                  Open Action Needed Queue ({fmt(stats.actionNeeded.length)})
                </Link>
              </Button>
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/purchase/indents">
                  <ClipboardList className="h-4 w-4 mr-2 text-primary" />
                  Browse All Requests &amp; Filters ({fmt(requests.length)})
                </Link>
              </Button>
              <Button variant="outline" asChild className="w-full justify-start">
                <Link href="/purchase/indents?stage=completed">
                  <ShoppingCart className="h-4 w-4 mr-2 text-emerald-600" />
                  View Completed Orders &amp; GRNs ({fmt(stats.completed.length)})
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Purchase Department Workflow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm text-muted-foreground">
            <p className="flex items-start gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0 mt-0.5">
                1
              </span>
              Verify Principal / Management-approved Goods indents, collect 3+ vendor quotations, and submit to Finance.
            </p>
            <p className="flex items-start gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0 mt-0.5">
                2
              </span>
              Once Finance approves a quotation, prepare the Purchase Order (PO) and submit to Finance for acceptance.
            </p>
            <p className="flex items-start gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0 mt-0.5">
                3
              </span>
              Upload the purchase receipt/bill and issue the Gate Pass to dispatch goods to the department.
            </p>
            <p className="flex items-start gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0 mt-0.5">
                4
              </span>
              Track delivery checkpoints (Received, Installed, Demonstration, Satisfied) and view the accepted GRN once completed.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
