"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import type { BudgetRequest } from "@/types";
import { BudgetForm } from "../BudgetForm";

function NewHODBudgetContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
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
        const res = await fetch(`/api/college/budget-requests/${encodeURIComponent(requestId)}`);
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
        router.push("/hod/budget");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [requestId, router]);

  const activeRequest = requestId && loadedId === requestId ? editingRequest : null;
  const isLoading = !!requestId && loadedId !== requestId;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" size="sm" onClick={() => router.push("/hod/budget")}>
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
      <Button
        variant="ghost"
        size="sm"
        onClick={() => router.push(requestId ? `/hod/budget/${encodeURIComponent(requestId)}` : "/hod/budget")}
      >
        <ArrowLeft className="h-4 w-4 mr-1" />
        {requestId ? "Back to Budget Details" : "Back to Budget"}
      </Button>

      <PageHeader
        title={
          activeRequest
            ? activeRequest.status === "RETURNED_TO_HOD"
              ? "Edit & Resubmit Budget"
              : "Fill & Submit Department Budget"
            : "Create Budget Request"
        }
        description={
          activeRequest
            ? `${activeRequest.department} — ${activeRequest.academicYear}`
            : "Prepare and submit a department budget request to the Principal."
        }
      />

      <BudgetForm
        editingRequest={activeRequest}
        defaultBudgetCycleId={cycleId}
        defaultAcademicYear={cycleAcademicYear}
        defaultTitle={cycleTitle}
        onCancel={() => router.push(requestId ? `/hod/budget/${encodeURIComponent(requestId)}` : "/hod/budget")}
        onSaved={() => router.push("/hod/budget")}
      />
    </div>
  );
}

export default function NewHODBudgetPage() {
  return (
    <Suspense fallback={<div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />}>
      <NewHODBudgetContent />
    </Suspense>
  );
}
