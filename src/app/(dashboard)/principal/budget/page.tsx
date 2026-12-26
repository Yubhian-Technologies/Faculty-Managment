"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, AlertTriangle, CheckCircle2, FileText, RefreshCw, Send } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BudgetCycleApprovalCard } from "./BudgetCycleApprovalCard";
import { BudgetSummaryCards } from "./BudgetSummaryCards";
import { BudgetRequestsList } from "./BudgetRequestsList";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency } from "@/lib/utils";
import { budgetRequestTotal, type BudgetCycle, type BudgetRequest } from "@/types";

export default function PrincipalBudgetPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isCollegeAdmin = user?.realRole === "COLLEGE_ADMIN";
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [pendingCycles, setPendingCycles] = useState<BudgetCycle[]>([]);
  const [approvedCycles, setApprovedCycles] = useState<BudgetCycle[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const [reqRes, cycleRes, approvedRes] = await Promise.all([
        fetch("/api/college/budget-requests"),
        fetch("/api/college/budget-cycles?status=PENDING_APPROVAL"),
        fetch("/api/college/budget-cycles?status=APPROVED"),
      ]);
      const reqData = (await reqRes.json()) as { requests?: BudgetRequest[]; error?: string };
      const cycleData = (await cycleRes.json()) as { cycles?: BudgetCycle[]; error?: string };
      const approvedData = (await approvedRes.json()) as { cycles?: BudgetCycle[] };
      if (!reqRes.ok) throw new Error(reqData.error ?? "Unable to load budget requests");
      if (!cycleRes.ok) throw new Error(cycleData.error ?? "Unable to load budget cycles");
      const list = reqData.requests ?? [];
      setRequests(list);
      setPendingCycles(cycleData.cycles ?? []);
      setApprovedCycles(approvedData.cycles ?? []);
      setSelectedIds(
        new Set(list.filter((r) => !r.isEmergency && r.status === "PRINCIPAL_ACCEPTED").map((r) => r.id))
      );
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to load budget data", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void (async () => { await load(); })();
  }, []);

  async function actOnCycle(cycleId: string, action: "APPROVE" | "REJECT" | "RETURN", remarks?: string) {
    const res = await fetch(`/api/college/budget-cycles/${cycleId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, remarks }),
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: string };
      toast({ variant: "destructive", title: "Unable to act on budget cycle", description: err.error });
      return;
    }
    toast({ variant: "success", title: `Budget cycle ${action === "APPROVE" ? "approved" : action === "REJECT" ? "rejected" : "returned"}` });
    void load();
  }

  const acceptedRequests = useMemo(
    () => requests.filter((r) => !r.isEmergency && r.status === "PRINCIPAL_ACCEPTED"),
    [requests]
  );

  const selectedAccepted = useMemo(
    () => acceptedRequests.filter((r) => selectedIds.has(r.id)),
    [acceptedRequests, selectedIds]
  );

  const notReadyRequests = useMemo(
    () =>
      requests.filter(
        (r) =>
          !r.isEmergency &&
          (r.status === "PENDING_SUBMISSION" ||
            r.status === "PENDING_PRINCIPAL_VERIFICATION" ||
            r.status === "RETURNED_TO_HOD")
      ),
    [requests]
  );

  const unselectedAccepted = useMemo(
    () => acceptedRequests.filter((r) => !selectedIds.has(r.id)),
    [acceptedRequests, selectedIds]
  );

  const isPartialSubmission = notReadyRequests.length > 0 || unselectedAccepted.length > 0;

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleConfirmSubmitToFinance() {
    if (selectedAccepted.length === 0) return;
    setIsSubmittingBatch(true);
    try {
      const res = await fetch("/api/college/budget-requests/submit-to-finance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestIds: selectedAccepted.map((r) => r.id) }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to submit budgets to Finance");
      }
      toast({
        variant: "success",
        title: `Submitted ${selectedAccepted.length} department budget(s) to Finance`,
      });
      setConfirmOpen(false);
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Submission failed",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsSubmittingBatch(false);
    }
  }

  const activeApprovedCycle = approvedCycles[0] ?? null;
  const awaitingOfficeReview =
    !!activeApprovedCycle && activeApprovedCycle.officeShared !== true;

  const terminal = new Set(["PRINCIPAL_REJECTED", "FINANCE_REJECTED", "MANAGEMENT_REJECTED"]);
  const approved = new Set(["PRINCIPAL_ACCEPTED", "L1_FROZEN", "FINANCE_APPROVED"]);
  const counts = {
    total: requests.length,
    pending: requests.filter((r) => !terminal.has(r.status) && !approved.has(r.status)).length,
    approved: requests.filter((r) => approved.has(r.status)).length,
    rejected: requests.filter((r) => terminal.has(r.status)).length,
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget"
        description="Department budget requests, approvals and fund tracking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => router.push("/principal/budget/report")}>
              <FileText className="h-4 w-4 mr-1" />
              Consolidated Report
            </Button>
            <Button variant="outline" size="sm" onClick={() => void load()} loading={isLoading}>
              <RefreshCw className="h-4 w-4 mr-1" />
              Refresh
            </Button>
            {!isCollegeAdmin && (
              <Button onClick={() => router.push("/principal/budget/new")}>Raise Emergency Request</Button>
            )}
          </div>
        }
      />

      {pendingCycles.map((cycle) => (
        <BudgetCycleApprovalCard
          key={cycle.id}
          cycle={cycle}
          onAct={(action, remarks) => actOnCycle(cycle.id, action, remarks)}
        />
      ))}

      {activeApprovedCycle && (
        <Card className={awaitingOfficeReview ? "border-amber-300 bg-amber-50/40" : "border-emerald-300 bg-emerald-50/40"}>
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            {awaitingOfficeReview ? (
              <div className="flex items-start gap-2.5 text-amber-950">
                <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">
                    College Office Review in Progress — {activeApprovedCycle.title}
                  </p>
                  <p className="text-xs text-amber-900 mt-0.5">
                    You can inspect all department &amp; office submissions live below. Accepting and submitting this cycle to Finance unlocks once College Office finalizes Staff Salary Hike %, fills Income/Office Budget, and clicks &quot;Share All with Principal / VP&quot;.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 text-emerald-950">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">
                    College Office Review Complete — Ready for Principal Acceptance ({activeApprovedCycle.title})
                  </p>
                  <p className="text-xs text-emerald-900 mt-0.5">
                    Shared by {activeApprovedCycle.officeSharedByName || "College Office"}. Review, accept departments/units, and submit to Finance.
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {acceptedRequests.length > 0 && (
        <Card className="border-emerald-300 bg-emerald-50/40">
          <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-base flex items-center gap-2 text-emerald-950">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Accepted Department Budgets — Ready to Submit to Finance ({acceptedRequests.length})
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Accept individual departments first, then submit all accepted departments together to Finance (or uncheck any you want to hold back).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-emerald-300 bg-background px-2.5 py-1 text-xs font-semibold text-emerald-900">
                Selected Total: {formatCurrency(selectedAccepted.reduce((s, r) => s + budgetRequestTotal(r), 0))}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setSelectedIds(
                    selectedAccepted.length === acceptedRequests.length
                      ? new Set()
                      : new Set(acceptedRequests.map((r) => r.id))
                  )
                }
              >
                {selectedAccepted.length === acceptedRequests.length ? "Clear Selection" : "Select All"}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={selectedAccepted.length === 0}
                onClick={() => setConfirmOpen(true)}
              >
                <Send className="h-3.5 w-3.5 mr-1.5" />
                Submit to Finance ({selectedAccepted.length})
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {acceptedRequests.map((r) => {
              const checked = selectedIds.has(r.id);
              return (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm"
                >
                  <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-[200px]">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleSelected(r.id)}
                    />
                    <div>
                      <span className="font-semibold">{r.department}</span>
                      <span className="text-muted-foreground"> · {r.title} ({r.academicYear})</span>
                    </div>
                  </label>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{formatCurrency(budgetRequestTotal(r))}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => router.push(`/principal/budget/${r.id}`)}
                    >
                      Review
                    </Button>
                  </div>
                </div>
              );
            })}
            {notReadyRequests.length > 0 && (
              <p className="text-xs text-amber-800 flex items-center gap-1.5 pt-1">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {notReadyRequests.length} other department(s) ({notReadyRequests.map((r) => r.department).join(", ")}) have not been accepted yet. You can still submit the selected departments now after confirming the warning.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <BudgetSummaryCards {...counts} />

      <BudgetRequestsList
        requests={requests}
        isLoading={isLoading}
        onSelectRequest={(r) => router.push(`/principal/budget/${r.id}`)}
      />

      <Dialog open={confirmOpen} onOpenChange={(open) => !isSubmittingBatch && setConfirmOpen(open)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {isPartialSubmission && <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />}
              {isPartialSubmission
                ? "Warning: Only Selected Departments Will Go to Finance"
                : "Confirm Submit to Finance"}
            </DialogTitle>
            <DialogDescription>
              {isPartialSubmission
                ? `Some departments have not filled or accepted their budgets yet. Only the ${selectedAccepted.length} department(s) listed below will be sent to Finance for budget allocation.`
                : `You are about to submit all ${selectedAccepted.length} accepted department budget(s) to Finance for final approval and budget allocation.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-emerald-800 uppercase tracking-wide">
                Departments Going to Finance ({selectedAccepted.length})
              </p>
              <div className="max-h-44 overflow-y-auto space-y-1.5 rounded-md border border-emerald-200 bg-emerald-50/40 p-2.5">
                {selectedAccepted.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                    <span>
                      <strong className="font-semibold">{r.department}</strong> — {r.title}
                    </span>
                    <span className="font-semibold">{formatCurrency(budgetRequestTotal(r))}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between font-semibold border-t pt-2">
              <span>Total Amount Going to Finance</span>
              <span>
                {formatCurrency(selectedAccepted.reduce((s, r) => s + budgetRequestTotal(r), 0))}
              </span>
            </div>
            {isPartialSubmission && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1.5">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  Departments NOT Included in This Submission ({notReadyRequests.length + unselectedAccepted.length})
                </p>
                <ul className="list-disc pl-4 space-y-0.5 max-h-32 overflow-y-auto text-amber-900">
                  {notReadyRequests.map((r) => (
                    <li key={r.id}>
                      <strong>{r.department}</strong> —{" "}
                      {r.status === "PENDING_SUBMISSION"
                        ? "Not filled by HOD yet"
                        : r.status === "RETURNED_TO_HOD"
                          ? "Returned to HOD"
                          : "Submitted by HOD (awaiting Principal acceptance)"}
                    </li>
                  ))}
                  {unselectedAccepted.map((r) => (
                    <li key={r.id}>
                      <strong>{r.department}</strong> — Accepted, unchecked by you
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isSubmittingBatch}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmSubmitToFinance()}
              loading={isSubmittingBatch}
            >
              <Send className="h-3.5 w-3.5 mr-1.5" />
              {isPartialSubmission
                ? `Yes, Submit Only These (${selectedAccepted.length}) to Finance`
                : "Confirm & Submit to Finance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
