"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { canInchargeEdit } from "@/lib/budget/incharge";
import { budgetRequestTotal, NON_RECURRING_CATEGORIES, RECURRING_CATEGORIES, type BudgetRequest } from "@/types";
import { BudgetForm } from "@/app/(dashboard)/hod/budget/BudgetForm";

// One budget the signed-in faculty member is the in-charge of. The API refuses anyone else (403); here the
// in-charge enters and saves the items (draft only) - the HOD reviews and submits.
export default function PanelBudgetDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [request, setRequest] = useState<BudgetRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/college/budget-requests/${params.id}`, { cache: "no-store" });
      const d = (await res.json()) as { request?: BudgetRequest; error?: string };
      if (!res.ok || !d.request) throw new Error(d.error ?? "Budget not found.");
      setRequest(d.request);
    } catch (err) {
      setRequest(null);
      toast({ variant: "destructive", title: "Unable to load the budget", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void (async () => { await load(); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  if (isLoading) return <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />;

  const back = (
    <Button variant="ghost" size="sm" onClick={() => router.push("/panel/budget")}>
      <ArrowLeft className="h-4 w-4 mr-1" />
      Back to Department Budget
    </Button>
  );

  if (!request) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-sm text-muted-foreground">Budget not found. It may have been reassigned.</p>
      </div>
    );
  }

  const editable = canInchargeEdit(request, user?.uid ?? "");

  return (
    <div className="space-y-6">
      {back}
      <PageHeader title={request.title} description={`${request.department} - ${request.academicYear}`} actions={<StatusBadge status={request.status} />} />

      {!editing && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between">
              Item Details
              <span className="text-sm font-semibold">{formatCurrency(budgetRequestTotal(request))}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <BudgetCategorySection label="Non Recurring" categories={NON_RECURRING_CATEGORIES} groups={request.nonRecurring} readOnly showPriority />
            <BudgetCategorySection label="Recurring" categories={RECURRING_CATEGORIES} groups={request.recurring} readOnly showPriority />
            <BudgetTotalsSummary nonRecurring={request.nonRecurring} recurring={request.recurring} />
            {request.lastDraftByName && request.lastDraftAt && (
              <p className="text-xs text-muted-foreground">Last saved by {request.lastDraftByName} on {formatDateTime(request.lastDraftAt)}.</p>
            )}
          </CardContent>
        </Card>
      )}

      {editable && !editing && (
        <Card>
          <CardContent className="pt-6">
            <Button onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4 mr-1" />
              Enter Budget
            </Button>
          </CardContent>
        </Card>
      )}

      {!editable && (
        <p className="text-sm text-muted-foreground">
          This budget is with the Principal or Finance now, so it can no longer be edited here.
        </p>
      )}

      {editable && editing && (
        <BudgetForm
          editingRequest={request}
          draftOnly
          onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); void load(); }}
        />
      )}
    </div>
  );
}
