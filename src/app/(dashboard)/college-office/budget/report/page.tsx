"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { PrincipalConsolidatedReport } from "@/components/shared/budget/PrincipalConsolidatedReport";
import { toast } from "@/hooks/useToast";
import type { BudgetRequest } from "@/types";

export default function CollegeOfficeBudgetReportPage() {
  const router = useRouter();
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  async function fetchReport() {
    setIsLoading(true);
    try {
      const r = await fetch("/api/college/budget-requests/consolidated");
      const d = (await r.json()) as { requests?: BudgetRequest[]; error?: string };
      if (!r.ok || d.error) throw new Error(d.error ?? "Unable to load consolidated report");
      setRequests(d.requests ?? []);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to load consolidated report",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch("/api/college/budget-requests/consolidated");
        const d = (await r.json()) as { requests?: BudgetRequest[]; error?: string };
        if (cancelled) return;
        if (!r.ok || d.error) throw new Error(d.error ?? "Unable to load consolidated report");
        setRequests(d.requests ?? []);
      } catch (err) {
        if (!cancelled) {
          toast({
            variant: "destructive",
            title: "Unable to load consolidated report",
            description: err instanceof Error ? err.message : undefined,
          });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push("/college-office/budget")} className="print:hidden">
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to College Office Budget
      </Button>

      <PageHeader
        title="Consolidated Budget Report (College Office)"
        description="Inspect Income, Department & Office budgets, Salary Hike effects, and edit submitted items before Principal submits to Finance."
        actions={
          <Button variant="outline" size="sm" onClick={() => void fetchReport()} loading={isLoading} className="print:hidden">
            <RefreshCw className="h-4 w-4 mr-1" />
            Refresh
          </Button>
        }
      />

      <PrincipalConsolidatedReport
        requests={requests}
        isLoading={isLoading}
        editBasePath="/college-office/budget/requests"
      />
    </div>
  );
}
