"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { formatCurrency } from "@/lib/utils";
import { canInchargeEdit } from "@/lib/budget/incharge";
import { budgetRequestTotal, type BudgetRequest } from "@/types";
import { useAuth } from "@/hooks/useAuth";

// Faculty > Department Budget: the budgets an HOD has named this person budget in-charge of. The API returns
// only those (budgetInchargeUid == you); the HOD submits, the in-charge enters and saves the items.
export default function PanelBudgetPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/budget-requests", { cache: "no-store" });
      const d = (await res.json()) as { requests?: BudgetRequest[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to load budgets.");
      setRequests(d.requests ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to load budgets", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void (async () => { await load(); })(); }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Department Budget"
        description="Budgets your HOD has made you the in-charge of. Enter the items and save; the HOD submits to the Principal."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} loading={isLoading}>
            <RefreshCw className="h-4 w-4 mr-1" />
            Refresh
          </Button>
        }
      />

      {isLoading ? (
        <div className="h-40 rounded-xl border bg-muted/30 animate-pulse" />
      ) : requests.length === 0 ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No budget has been assigned to you.</CardContent></Card>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => {
            const editable = canInchargeEdit(r, user?.uid ?? "");
            return (
              <Card key={r.id}>
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">{r.title}</p>
                    <p className="text-xs text-muted-foreground">{r.department} - {r.academicYear} - {formatCurrency(budgetRequestTotal(r))}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={r.status} />
                    <Button size="sm" variant={editable ? "default" : "outline"} onClick={() => router.push(`/panel/budget/${r.id}`)}>
                      {editable ? "Enter Budget" : "View"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
