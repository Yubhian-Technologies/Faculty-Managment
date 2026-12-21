"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { BudgetCycleApprovalCard } from "./BudgetCycleApprovalCard";
import { BudgetSummaryCards } from "./BudgetSummaryCards";
import { BudgetRequestsList } from "./BudgetRequestsList";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import type { BudgetCycle, BudgetRequest } from "@/types";

export default function PrincipalBudgetPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isCollegeAdmin = user?.realRole === "COLLEGE_ADMIN";
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [pendingCycles, setPendingCycles] = useState<BudgetCycle[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  async function load() {
    setIsLoading(true);
    try {
      const [reqRes, cycleRes] = await Promise.all([
        fetch("/api/college/budget-requests"),
        fetch("/api/college/budget-cycles?status=PENDING_APPROVAL"),
      ]);
      const reqData = (await reqRes.json()) as { requests?: BudgetRequest[]; error?: string };
      const cycleData = (await cycleRes.json()) as { cycles?: BudgetCycle[]; error?: string };
      if (!reqRes.ok) throw new Error(reqData.error ?? "Unable to load budget requests");
      if (!cycleRes.ok) throw new Error(cycleData.error ?? "Unable to load budget cycles");
      setRequests(reqData.requests ?? []);
      setPendingCycles(cycleData.cycles ?? []);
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

  const terminal = new Set(["PRINCIPAL_REJECTED", "FINANCE_REJECTED", "MANAGEMENT_REJECTED"]);
  const approved = new Set(["L1_FROZEN", "FINANCE_APPROVED"]);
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
          <div className="flex items-center gap-2">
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

      <BudgetSummaryCards {...counts} />

      <BudgetRequestsList
        requests={requests}
        isLoading={isLoading}
        onSelectRequest={(r) => router.push(`/principal/budget/${r.id}`)}
      />
    </div>
  );
}
