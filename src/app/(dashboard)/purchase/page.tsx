"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShoppingCart, Clock, CheckCircle2, ShoppingBag } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import type { IndentRequest } from "@/types";

export default function PurchaseDashboard() {
  const user = useAuthStore((s) => s.user);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const [stats, setStats] = useState({
    pendingReview: null as number | null,
    awaitingFinance: null as number | null,
    readyToPurchase: null as number | null,
    completed: null as number | null,
  });

  useEffect(() => {
    fetch("/api/purchase/indents/overview")
      .then((r) => r.json() as Promise<{ indents: IndentRequest[] }>)
      .then((d) => d.indents ?? [])
      .then((requests) => {
        setStats({
          pendingReview: requests.filter((r) => r.status === "PENDING_PURCHASE_REVIEW" || r.status === "PURCHASE_ACCEPTED" || r.status === "RETURNED_TO_PURCHASE" || r.status === "PO_RETURNED_TO_PURCHASE").length,
          awaitingFinance: requests.filter((r) => r.status === "PENDING_FINANCE_REVIEW" || r.status === "PO_PENDING_FINANCE").length,
          readyToPurchase: requests.filter((r) => r.status === "APPROVED" || r.status === "PO_APPROVED" || r.status === "GOODS_PURCHASED").length,
          completed: requests.filter((r) => r.status === "COMPLETED").length,
        });
      })
      .catch(() => {});
  }, []);

  const fmt = (n: number | null) => (n === null ? "…" : String(n));

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user?.name ?? "Purchase"}`}
        description="Obtain quotations, track the purchase of goods and submit receipts to Finance."
      />

      {!isHidden("/purchase/indents") && (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[
          { label: "Needs Quotations", value: fmt(stats.pendingReview), icon: Clock, color: "text-yellow-600 bg-yellow-50" },
          { label: "With Finance", value: fmt(stats.awaitingFinance), icon: ShoppingCart, color: "text-purple-600 bg-purple-50" },
          { label: "Ready to Purchase", value: fmt(stats.readyToPurchase), icon: ShoppingBag, color: "text-teal-600 bg-teal-50" },
          { label: "Completed", value: fmt(stats.completed), icon: CheckCircle2, color: "text-green-600 bg-green-50" },
        ].map((stat) => (
          <Link key={stat.label} href="/purchase/indents">
            <Card className="hover:shadow-md transition-shadow cursor-pointer">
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

      <div className="grid gap-4 md:grid-cols-2">
        {!isHidden("/purchase/indents") && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button variant="outline" asChild className="w-full justify-start">
              <Link href="/purchase/indents">
                <ShoppingCart className="h-4 w-4 mr-2" />
                Review Indent & Purchase Clearance Requests
              </Link>
            </Button>
          </CardContent>
        </Card>
        )}


        <Card>
          <CardHeader>
            <CardTitle className="text-base">Workflow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">1</span>
              The HOD raises an indent against the department budget.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">2</span>
              Obtain at least 3 vendor quotations and recommend one.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">3</span>
              Finance reviews the request, releases the funds and gives approval.
            </p>
            <p className="flex items-center gap-2">
              <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">4</span>
              Buy the goods, upload the receipt, issue the Gate Pass, and track HOD verification &amp; GRN acceptance.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
