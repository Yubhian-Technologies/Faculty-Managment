"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, CalendarClock, Hourglass, CheckCircle2, Eye } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { BudgetSummaryCards } from "./BudgetSummaryCards";
import { BudgetRequestsTable } from "./BudgetRequestsTable";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { formatDate } from "@/lib/utils";
import { daysRemaining, type BudgetCycle, type BudgetRequest } from "@/types";

export default function HODBudgetPage() {
  const router = useRouter();
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeCycle, setActiveCycle] = useState<BudgetCycle | null>(null);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/budget-requests");
      const d = (await res.json()) as { requests?: BudgetRequest[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? `Request failed (${res.status})`);
      setRequests(d.requests ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to load budget requests", description: err instanceof Error ? err.message : undefined });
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
      toast({ variant: "destructive", title: "Unable to load budget cycle", description: err instanceof Error ? err.message : undefined });
    }
  }

  useEffect(() => {
    void (async () => {
      await load();
      await loadActiveCycle();
    })();
  }, []);

  // This department's own budget for the active cycle, if one's been seeded.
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

  // "Create Budget" in the active cycle banner opens the department's cycle budget
  // detail screen first so the HOD can assign a Budget In-charge (or click
  // "Fill & Submit Budget" at the bottom to open /hod/budget/new?requestId=...).
  function openCycleBudget() {
    if (cycleNeedsAction && myCycleStub) {
      router.push(`/hod/budget/${myCycleStub.id}`);
    } else if (activeCycle) {
      const qs = new URLSearchParams({
        cycleId: activeCycle.id,
        academicYear: activeCycle.financialYear,
        title: activeCycle.title,
      });
      router.push(`/hod/budget/new?${qs.toString()}`);
    } else {
      router.push("/hod/budget/new");
    }
  }

  function openNewRequest() {
    router.push("/hod/budget/new");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget"
        description="View and manage department budget requests."
        actions={
          <Button variant="outline" size="sm" onClick={() => { void load(); void loadActiveCycle(); }} loading={isLoading}>
            <RefreshCw className="h-4 w-4 mr-1" />
            Refresh
          </Button>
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
                    onClick={() => router.push(`/hod/budget/${myCycleStub.id}`)}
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

      <BudgetSummaryCards
        {...requestCounts}
        showForm={false}
        onNewRequest={openNewRequest}
      />

      <BudgetRequestsTable
        requests={requests}
        isLoading={isLoading}
        onEditRequest={(request) => router.push(`/hod/budget/${request.id}`)}
        onViewRequest={(request) => router.push(`/hod/budget/${request.id}`)}
      />
    </div>
  );
}
