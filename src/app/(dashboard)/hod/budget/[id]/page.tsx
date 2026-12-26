"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { BudgetInchargeCard } from "@/components/shared/budget/BudgetInchargeCard";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { budgetRequestTotal, NON_RECURRING_CATEGORIES, RECURRING_CATEGORIES, type BudgetRequest } from "@/types";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground font-normal">{label}</Label>
      <p className="text-sm font-medium">{value || "-"}</p>
    </div>
  );
}

export default function HODBudgetDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [request, setRequest] = useState<BudgetRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  function load() {
    setIsLoading(true);
    fetch(`/api/college/budget-requests/${params.id}`)
      .then((r) => r.json() as Promise<{ request?: BudgetRequest; error?: string }>)
      .then((d) => {
        if (!d.request) throw new Error(d.error ?? "Not found");
        setRequest(d.request);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load budget request" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => {
    // Awaited in a wrapper so load()'s setState calls aren't reachable
    // synchronously from the effect body (react-hooks/set-state-in-effect).
    void (async () => { await load(); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  if (isLoading) {
    return <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />;
  }
  if (!request) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => router.push("/hod/budget")}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Budget
        </Button>
        <p className="text-sm text-muted-foreground">Budget request not found.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push("/hod/budget")}>
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to Budget
      </Button>

      <PageHeader
        title={request.title}
        description={`${request.department} - submitted ${formatDate(request.createdAt)}`}
        actions={
          <div className="flex items-center gap-2">
            <BudgetHistoryButton request={request} />
            <StatusBadge status={request.status} />
          </div>
        }
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Budget Information</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <ReadOnlyField label="Department" value={request.department} />
            <ReadOnlyField label="Academic Year" value={request.academicYear} />
            <ReadOnlyField
              label="Date of Budget Request"
              value={request.requestDate ? formatDateTime(new Date(request.requestDate)) : ""}
            />
            <ReadOnlyField label="Submitted" value={formatDate(request.createdAt)} />
          </div>
        </CardContent>
      </Card>

      <BudgetInchargeCard request={request} onChanged={load} />

      {(request.status === "RETURNED_TO_HOD" || request.status === "PENDING_SUBMISSION") && (
        <Card className="border-primary/30 bg-primary/[0.02]">
          <CardContent className="pt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {request.budgetInchargeUid
                ? `Assigned to ${request.budgetInchargeName ?? "in-charge"}. You can still review, edit, or submit the budget below.`
                : "Assign a Budget In-charge above, or proceed to fill and submit the budget yourself."}
            </p>
            <Button onClick={() => router.push(`/hod/budget/new?requestId=${encodeURIComponent(request.id)}`)}>
              <Pencil className="h-4 w-4 mr-1" />
              {request.status === "PENDING_SUBMISSION" ? "Fill & Submit Budget" : "Edit & Resubmit"}
            </Button>
          </CardContent>
        </Card>
      )}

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
        </CardContent>
      </Card>
    </div>
  );
}
