"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Eye,
  Hourglass,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { BudgetSummaryCards } from "@/app/(dashboard)/hod/budget/BudgetSummaryCards";
import { BudgetRequestsTable } from "@/app/(dashboard)/hod/budget/BudgetRequestsTable";
import { BudgetForm } from "@/app/(dashboard)/hod/budget/BudgetForm";
import { OfficeBudgetControlPanel } from "@/components/shared/budget/OfficeBudgetControlPanel";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { getBudgetOfficeUnit } from "@/lib/budget/budgetUnits";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  budgetRequestTotal,
  daysRemaining,
  type BudgetCycle,
  type BudgetRequest,
  type UserRole,
} from "@/types";

export function UnitBudgetListView({ unitRole }: { unitRole: UserRole }) {
  const router = useRouter();
  const unit = getBudgetOfficeUnit(unitRole)!;
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeCycle, setActiveCycle] = useState<BudgetCycle | null>(null);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/college/budget-requests?unitRole=${encodeURIComponent(unitRole)}`);
      const d = (await res.json()) as { requests?: BudgetRequest[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? `Request failed (${res.status})`);
      setRequests(d.requests ?? []);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to load budget requests",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  }

  async function loadActiveCycle() {
    try {
      const res = await collegeFetch("/api/college/budget-cycles?status=APPROVED");
      const d = (await res.json()) as { cycles?: BudgetCycle[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? `Request failed (${res.status})`);
      setActiveCycle(d.cycles?.[0] ?? null);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to load budget cycle",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  useEffect(() => {
    void (async () => {
      await load();
      await loadActiveCycle();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitRole]);

  const myCycleStub = useMemo(
    () => (activeCycle ? requests.find((r) => r.budgetCycleId === activeCycle.id) ?? null : null),
    [activeCycle, requests]
  );
  const remaining = activeCycle ? daysRemaining(activeCycle.submissionDeadline) : null;
  const cycleClosed = !!activeCycle && remaining !== null && remaining < 0 && !activeCycle.allowLateSubmission;
  const cycleNeedsAction =
    !!myCycleStub &&
    ((myCycleStub.status === "PENDING_SUBMISSION" && !cycleClosed) || myCycleStub.status === "RETURNED_TO_HOD");
  const cycleCanStartFallback = !!activeCycle && !myCycleStub && !cycleClosed;
  const cycleSubmitted =
    !!myCycleStub &&
    myCycleStub.status !== "PENDING_SUBMISSION" &&
    myCycleStub.status !== "RETURNED_TO_HOD";

  const requestCounts = useMemo(() => {
    const terminal = new Set(["PRINCIPAL_REJECTED", "FINANCE_REJECTED", "MANAGEMENT_REJECTED"]);
    const approved = new Set(["PRINCIPAL_ACCEPTED", "L1_FROZEN", "FINANCE_APPROVED"]);
    return {
      total: requests.length,
      pending: requests.filter((r) => !terminal.has(r.status) && !approved.has(r.status)).length,
      approved: requests.filter((r) => approved.has(r.status)).length,
      rejected: requests.filter((r) => terminal.has(r.status)).length,
    };
  }, [requests]);

  function openCycleBudget() {
    if (cycleNeedsAction && myCycleStub) {
      router.push(`${unit.basePath}/new?requestId=${encodeURIComponent(myCycleStub.id)}`);
    } else if (activeCycle) {
      const qs = new URLSearchParams({
        cycleId: activeCycle.id,
        academicYear: activeCycle.financialYear,
        title: activeCycle.title,
      });
      router.push(`${unit.basePath}/new?${qs.toString()}`);
    } else {
      router.push(`${unit.basePath}/new`);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${unit.label} Budget`}
        description={`Prepare and submit ${unit.label} budget requests to the Principal / VP.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {unitRole === "COLLEGE_OFFICE" && (
              <Button variant="outline" size="sm" onClick={() => router.push("/college-office/budget/report")}>
                Consolidated Report &amp; Dept Review
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void load();
                void loadActiveCycle();
              }}
              loading={isLoading}
            >
              <RefreshCw className="h-4 w-4 mr-1" />
              Refresh
            </Button>
            <Button size="sm" onClick={() => router.push(`${unit.basePath}/new`)}>
              <Plus className="h-4 w-4 mr-1" />
              New Budget Request
            </Button>
          </div>
        }
      />

      {activeCycle && (
        <Card
          className={
            cycleSubmitted
              ? "border-emerald-200 bg-emerald-50/30"
              : myCycleStub?.status === "RETURNED_TO_HOD"
                ? "border-orange-300 bg-orange-50/30"
                : cycleNeedsAction || cycleCanStartFallback
                  ? "border-primary/30"
                  : undefined
          }
        >
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-primary" />
                <div>
                  <p className="text-xs text-muted-foreground">Active Budget Cycle</p>
                  <p className="text-sm font-semibold">{activeCycle.title}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Hourglass className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground">Submission Deadline</p>
                  <p className="text-sm font-semibold">
                    {formatDate(new Date(activeCycle.submissionDeadline))}
                    {cycleSubmitted ? (
                      <span className="text-emerald-700 font-medium"> · Submitted</span>
                    ) : (
                      remaining !== null && (
                        <span className="text-muted-foreground font-normal">
                          {" "}· {remaining < 0 ? "Closed" : `${remaining} day(s) left`}
                        </span>
                      )
                    )}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {cycleSubmitted && myCycleStub && (
                <>
                  <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    You have submitted
                  </Badge>
                  <StatusBadge status={myCycleStub.status} />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(`${unit.basePath}/${myCycleStub.id}`)}
                  >
                    <Eye className="h-3.5 w-3.5 mr-1" />
                    View Submission
                  </Button>
                </>
              )}
              {(cycleNeedsAction || cycleCanStartFallback) && (
                <Button onClick={openCycleBudget}>
                  {myCycleStub?.status === "RETURNED_TO_HOD" ? "Edit & Resubmit" : "Create Budget"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {unitRole === "COLLEGE_OFFICE" && (
        <OfficeBudgetControlPanel
          activeCycle={activeCycle}
          onCycleUpdated={() => {
            void load();
            void loadActiveCycle();
          }}
        />
      )}

      <BudgetSummaryCards
        {...requestCounts}
        showForm={false}
      />

      <BudgetRequestsTable
        requests={requests}
        isLoading={isLoading}
        onEditRequest={(request) => router.push(`${unit.basePath}/new?requestId=${encodeURIComponent(request.id)}`)}
        onViewRequest={(request) => router.push(`${unit.basePath}/${request.id}`)}
      />
    </div>
  );
}

function UnitBudgetNewContent({ unitRole }: { unitRole: UserRole }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const unit = getBudgetOfficeUnit(unitRole)!;
  const requestId = searchParams.get("requestId");
  const cycleId = searchParams.get("cycleId") || undefined;
  const cycleAcademicYear = searchParams.get("academicYear") || undefined;
  const cycleTitle = searchParams.get("title") || undefined;

  const [editingRequest, setEditingRequest] = useState<BudgetRequest | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  useEffect(() => {
    if (!requestId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/college/budget-requests/${encodeURIComponent(requestId)}?unitRole=${encodeURIComponent(unitRole)}`
        );
        const d = (await res.json()) as { request?: BudgetRequest; error?: string };
        if (cancelled) return;
        if (!res.ok || !d.request) throw new Error(d.error ?? "Budget request not found");
        setEditingRequest(d.request);
        setLoadedId(requestId);
      } catch (err) {
        if (cancelled) return;
        toast({
          variant: "destructive",
          title: "Unable to load budget request",
          description: err instanceof Error ? err.message : undefined,
        });
        router.push(unit.basePath);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestId, unitRole, unit.basePath, router]);

  const activeRequest = requestId && loadedId === requestId ? editingRequest : null;
  const isLoading = !!requestId && loadedId !== requestId;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" size="sm" onClick={() => router.push(unit.basePath)}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Budget
        </Button>
        <div className="space-y-2">
          <div className="h-8 w-64 rounded-md bg-muted/50 animate-pulse" />
          <div className="h-4 w-48 rounded-md bg-muted/40 animate-pulse" />
        </div>
        <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push(unit.basePath)}>
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to {unit.label} Budget
      </Button>

      <PageHeader
        title={
          activeRequest
            ? activeRequest.status === "RETURNED_TO_HOD"
              ? `Edit & Resubmit ${unit.label} Budget`
              : `Fill & Submit ${unit.label} Budget`
            : `Create ${unit.label} Budget Request`
        }
        description={
          activeRequest
            ? `${activeRequest.department} — ${activeRequest.academicYear}`
            : `Prepare and submit a ${unit.label} budget request to the Principal / VP.`
        }
      />

      <BudgetForm
        unitRole={unitRole}
        editingRequest={activeRequest}
        defaultBudgetCycleId={cycleId}
        defaultAcademicYear={cycleAcademicYear}
        defaultTitle={cycleTitle}
        onCancel={() => router.push(unit.basePath)}
        onSaved={() => router.push(unit.basePath)}
      />
    </div>
  );
}

export function UnitBudgetNewView({ unitRole }: { unitRole: UserRole }) {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />}>
      <UnitBudgetNewContent unitRole={unitRole} />
    </Suspense>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground font-normal">{label}</Label>
      <p className="text-sm font-medium">{value || "-"}</p>
    </div>
  );
}

export function UnitBudgetDetailView({ unitRole }: { unitRole: UserRole }) {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const unit = getBudgetOfficeUnit(unitRole)!;
  const [request, setRequest] = useState<BudgetRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setIsLoading(true);
      try {
        const res = await fetch(
          `/api/college/budget-requests/${encodeURIComponent(params.id)}?unitRole=${encodeURIComponent(unitRole)}`
        );
        const d = (await res.json()) as { request?: BudgetRequest; error?: string };
        if (cancelled) return;
        if (!res.ok || !d.request) throw new Error(d.error ?? "Not found");
        setRequest(d.request);
      } catch {
        if (!cancelled) toast({ variant: "destructive", title: "Unable to load budget request" });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.id, unitRole]);

  if (isLoading) {
    return <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />;
  }
  if (!request) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => router.push(unit.basePath)}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Budget
        </Button>
        <p className="text-sm text-muted-foreground">Budget request not found.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push(unit.basePath)}>
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to {unit.label} Budget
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
            <ReadOnlyField label="Office / Unit" value={request.department} />
            <ReadOnlyField label="Academic Year" value={request.academicYear} />
            <ReadOnlyField
              label="Date of Budget Request"
              value={request.requestDate ? formatDateTime(new Date(request.requestDate)) : ""}
            />
            <ReadOnlyField label="Submitted" value={formatDate(request.createdAt)} />
          </div>
        </CardContent>
      </Card>

      {(request.status === "RETURNED_TO_HOD" || request.status === "PENDING_SUBMISSION") && (
        <Card className="border-primary/30 bg-primary/[0.02]">
          <CardContent className="pt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Fill in your office&apos;s Non Recurring and Recurring requirements and submit to the Principal / VP.
            </p>
            <Button onClick={() => router.push(`${unit.basePath}/new?requestId=${encodeURIComponent(request.id)}`)}>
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
          {(() => {
            const template = getBudgetTemplateForUnit(unitRole);
            return (
              <>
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
                />
                <BudgetCategorySection
                  label="Recurring"
                  categories={template.recurringCategories}
                  subCategoriesMap={template.subCategories}
                  groups={request.recurring}
                  readOnly
                />
                <BudgetTotalsSummary
                  income={request.income}
                  isCollegeOffice={template.isCollegeOfficeTemplate}
                  nonRecurring={request.nonRecurring}
                  recurring={request.recurring}
                />
              </>
            );
          })()}
        </CardContent>
      </Card>
    </div>
  );
}
