"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Pencil, Percent, Save, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { BudgetForm } from "@/app/(dashboard)/hod/budget/BudgetForm";
import { budgetUnitTypeForRequest } from "@/lib/budget/budgetUnits";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { isStaffSalariesItem, itemTotal, type BudgetRequest } from "@/types";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground font-normal">{label}</Label>
      <p className="text-sm font-medium">{value || "—"}</p>
    </div>
  );
}

export default function CollegeOfficeInspectEditBudgetPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [request, setRequest] = useState<BudgetRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [hikeInput, setHikeInput] = useState<string>("0");
  const [isApplyingHike, setIsApplyingHike] = useState(false);

  async function syncHikeValue(req: BudgetRequest) {
    try {
      const r = await fetch(`/api/college/budget-salary-hikes?academicYear=${encodeURIComponent(req.academicYear)}`);
      if (!r.ok) return;
      const d = (await r.json()) as {
        config?: { defaultHikePercent?: number; departmentHikes?: Record<string, number> };
      };
      const deptVal = d.config?.departmentHikes?.[req.department];
      const eff = deptVal !== undefined ? deptVal : (d.config?.defaultHikePercent ?? 0);
      setHikeInput(String(eff));
    } catch {
      // keep existing input value
    }
  }

  async function reloadRequest() {
    setIsLoading(true);
    try {
      const r = await fetch(`/api/college/budget-requests/${encodeURIComponent(params.id)}`);
      const d = (await r.json()) as { request?: BudgetRequest; error?: string };
      if (!r.ok || !d.request) throw new Error(d.error ?? "Not found");
      setRequest(d.request);
      void syncHikeValue(d.request);
    } catch {
      toast({ variant: "destructive", title: "Unable to load budget request" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch(`/api/college/budget-requests/${encodeURIComponent(params.id)}`);
        const d = (await r.json()) as { request?: BudgetRequest; error?: string };
        if (cancelled) return;
        if (!r.ok || !d.request) throw new Error(d.error ?? "Not found");
        setRequest(d.request);
        void syncHikeValue(d.request);
      } catch {
        if (!cancelled) toast({ variant: "destructive", title: "Unable to load budget request" });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  async function handleApplyDeptHike() {
    if (!request) return;
    setIsApplyingHike(true);
    try {
      const res = await fetch("/api/college/budget-salary-hikes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          academicYear: request.academicYear,
          department: request.department,
          hikePercent: Number(hikeInput) || 0,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to apply Salary Hike %");
      toast({
        variant: "success",
        title: `Applied ${Number(hikeInput) || 0}% salary hike to ${request.department}`,
      });
      await reloadRequest();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Failed to apply Salary Hike %",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsApplyingHike(false);
    }
  }

  if (isLoading) {
    return <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />;
  }
  if (!request) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => router.push("/college-office/budget/report")}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Consolidated Report
        </Button>
        <p className="text-sm text-muted-foreground">Budget request not found.</p>
      </div>
    );
  }

  const template = getBudgetTemplateForUnit(request.unitRole);
  const isAcademicDept = budgetUnitTypeForRequest(request) === "DEPARTMENT";
  const canEdit =
    !request.isEmergency &&
    ["PENDING_SUBMISSION", "PENDING_PRINCIPAL_VERIFICATION", "RETURNED_TO_HOD", "PRINCIPAL_ACCEPTED"].includes(
      request.status
    );
  const canQuickEditHike =
    isAcademicDept &&
    !request.isEmergency &&
    ["PENDING_SUBMISSION", "RETURNED_TO_HOD", "PENDING_PRINCIPAL_VERIFICATION"].includes(request.status);

  const staffSalaryItems = (request.recurring ?? []).flatMap((g) =>
    (g.items ?? [])
      .filter((it) => isStaffSalariesItem(g.category, it, g.subCategory))
      .map((it) => ({
        item: it,
        annual: itemTotal(it, g.category, it.subCategory ?? g.subCategory),
      }))
  );
  const currentAnnualStaffTotal = staffSalaryItems.reduce((s, e) => s + e.annual, 0);
  const currentMonthlyStaffTotal = staffSalaryItems.reduce((s, e) => s + (Number(e.item.price) || 0), 0);

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push("/college-office/budget/report")}>
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to Consolidated Report
      </Button>

      <PageHeader
        title={request.title}
        description={`${request.department} · AY ${request.academicYear}`}
        actions={
          <div className="flex items-center gap-2">
            <BudgetHistoryButton request={request} />
            <StatusBadge status={request.status} />
            {canEdit && !isEditing && (
              <Button size="sm" variant="outline" onClick={() => setIsEditing(true)}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" />
                Edit Items &amp; Amounts
              </Button>
            )}
          </div>
        }
      />

      {canQuickEditHike && !isEditing && (
        <Card className="border-emerald-300 bg-emerald-50/40">
          <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Percent className="h-4 w-4 text-emerald-700" />
                <span className="text-sm font-semibold text-emerald-950">
                  Staff Salary Hike % — {request.department}
                </span>
              </div>
              <p className="text-xs text-emerald-900">
                Current Staff Salaries:{" "}
                <strong>{formatCurrency(currentMonthlyStaffTotal)}/mo</strong> ({formatCurrency(currentAnnualStaffTotal)}/yr)
                {" · "}Apply the increment % here directly without entering full Edit mode.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  step="0.5"
                  min={-50}
                  max={200}
                  value={hikeInput}
                  onChange={(e) => setHikeInput(e.target.value)}
                  className="w-24 h-9 text-sm bg-background text-right font-semibold"
                  aria-label="Salary Hike Percentage"
                />
                <span className="text-sm font-medium text-emerald-950">%</span>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleApplyDeptHike()}
                loading={isApplyingHike}
              >
                <Save className="h-3.5 w-3.5 mr-1.5" />
                Apply Hike %
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-blue-200 bg-blue-50/40">
        <CardContent className="p-3.5 flex items-start gap-2.5 text-xs text-blue-950">
          <ShieldAlert className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
          <span>
            College Office can inspect and edit items/amounts here. Only <strong>Principal / VP</strong> gives final acceptance and submits budgets to Finance.
          </span>
        </CardContent>
      </Card>

      {isEditing ? (
        <BudgetForm
          editingRequest={request}
          unitRole={request.unitRole}
          mode="edit"
          onCancel={() => setIsEditing(false)}
          onSaved={() => {
            setIsEditing(false);
            void reloadRequest();
          }}
        />
      ) : (
        <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Budget Information</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <ReadOnlyField label="Department / Unit" value={request.department} />
                <ReadOnlyField label="Academic Year" value={request.academicYear} />
                <ReadOnlyField label="Submitted By" value={request.hodName} />
                <ReadOnlyField
                  label="Requested Date"
                  value={request.requestDate ? formatDateTime(new Date(request.requestDate)) : formatDate(request.createdAt)}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Item Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {(template.hasIncome || (request.income ?? []).length > 0) && (
                <BudgetCategorySection
                  label="Income (Projected Revenue)"
                  categories={template.incomeCategories}
                  subCategoriesMap={template.subCategories}
                  groups={request.income ?? []}
                  readOnly
                />
              )}
              <BudgetCategorySection
                label="Non Recurring"
                categories={template.nonRecurringCategories}
                subCategoriesMap={template.subCategories}
                groups={request.nonRecurring}
                readOnly
                showPriority
              />
              <BudgetCategorySection
                label="Recurring"
                categories={template.recurringCategories}
                subCategoriesMap={template.subCategories}
                groups={request.recurring}
                readOnly
                showPriority
              />
              <BudgetTotalsSummary
                income={request.income}
                isCollegeOffice={template.isCollegeOfficeTemplate}
                nonRecurring={request.nonRecurring}
                recurring={request.recurring}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
