"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { PrincipalConsolidatedReport } from "@/components/shared/budget/PrincipalConsolidatedReport";
import { toast } from "@/hooks/useToast";
import type { BudgetRequest } from "@/types";

export default function PrincipalBudgetReportPage() {
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  function load() {
    setIsLoading(true);
    fetch("/api/college/budget-requests")
      .then((r) => r.json() as Promise<{ requests: BudgetRequest[] }>)
      .then((d) => setRequests(d.requests ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load budget requests" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Consolidated Budget Report"
        description="Complete consolidated statement across all Academic Departments and Offices / Cells."
        actions={
          <Button variant="outline" size="sm" onClick={load} loading={isLoading} className="print:hidden">
            <RefreshCw className="h-4 w-4 mr-1" />
            Refresh
          </Button>
        }
      />
      <PrincipalConsolidatedReport requests={requests} isLoading={isLoading} />
    </div>
  );
}
