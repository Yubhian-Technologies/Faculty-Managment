"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, FileText, Upload, Building2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { fetchWithSessionRefresh } from "@/lib/auth/refreshClientSession";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { BudgetRequest } from "@/types";

type Row = BudgetRequest & { collegeId: string; collegeName: string };

// Non-Goods emergency requests Finance has already approved - Finance can attach a
// report here (any file form) for the requesting Principal/VP to view. Goods requests
// don't appear: they continue into the existing Purchase Clearance pipeline instead.
export function EmergencyReportUpload({
  onCountChange,
}: {
  onCountChange?: (pendingCount: number) => void;
} = {}) {
  const [requests, setRequests] = useState<Row[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  function load(isCancelled?: () => boolean) {
    setIsLoading(true);
    // FINANCE is a GLOBAL role overseeing every college - fan out across all
    // of them instead of whichever college the sidebar has "selected".
    void fetchWithSessionRefresh("/api/finance/budget-requests/overview?status=FINANCE_APPROVED&isEmergency=true")
      .then((r) => r.json() as Promise<{ requests?: Row[]; error?: string }>)
      .then((d) => {
        if (isCancelled?.()) return;
        const list = (d.requests ?? []).filter((r) => r.emergencyType === "NON_GOODS");
        setRequests(list);
        onCountChange?.(list.filter((r) => !r.reportFileUrl).length);
      })
      .catch(() => {
        if (!isCancelled?.()) toast({ variant: "destructive", title: "Unable to load emergency requests" });
      })
      .finally(() => {
        if (!isCancelled?.()) setIsLoading(false);
      });
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => { await load(() => cancelled); })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- run on mount

  async function handleFileChosen(request: Row, file: File | undefined) {
    if (!file) return;
    setUploadingId(request.id);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetchWithSessionRefresh("/api/upload/budget-report", { method: "POST", body: formData });
      if (!uploadRes.ok) {
        const err = (await uploadRes.json()) as { error?: string };
        throw new Error(err.error ?? "Upload failed");
      }
      const { url, fileName } = (await uploadRes.json()) as { url: string; fileName: string };

      const patchRes = await fetchWithSessionRefresh(`/api/college/budget-requests/${request.id}?collegeId=${encodeURIComponent(request.collegeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportFileUrl: url, reportFileName: fileName }),
      });
      if (!patchRes.ok) {
        const err = (await patchRes.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to attach report");
      }

      toast({ variant: "success", title: "Report sent to Principal" });
      load();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to upload report", description: err instanceof Error ? err.message : undefined });
    } finally {
      setUploadingId(null);
    }
  }

  if (isLoading) {
    return <div className="space-y-3">{[1, 2].map((i) => <CardSkeleton key={i} />)}</div>;
  }

  if (requests.length === 0) {
    return (
      <EmptyState
        title="No emergency reports pending"
        description="Approved Non-Goods emergency requests awaiting a report will appear here."
        icon={<AlertTriangle className="h-8 w-8" />}
      />
    );
  }

  return (
    <div className="space-y-3">
      {requests.map((item) => {
        const isUploadingThis = uploadingId === item.id;
        return (
          <Card key={item.id}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="font-semibold text-sm">{item.department}</span>
                    <Badge variant="destructive" className="text-xs gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      Emergency · Non-Goods
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{item.title} · {item.collegeName} - requested by {item.hodName} on {formatDate(item.createdAt)}</p>
                </div>
                <BudgetHistoryButton request={item} />
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              {item.reportFileUrl ? (
                <a
                  href={item.reportFileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  <FileText className="h-4 w-4" />
                  {item.reportFileName ?? "View Report"} - sent to Principal
                </a>
              ) : (
                <div>
                  <input
                    ref={(el) => { fileInputRefs.current[item.id] = el; }}
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                    className="hidden"
                    onChange={(e) => void handleFileChosen(item, e.target.files?.[0])}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    loading={isUploadingThis}
                    disabled={uploadingId !== null && !isUploadingThis}
                    onClick={() => fileInputRefs.current[item.id]?.click()}
                  >
                    <Upload className="h-3.5 w-3.5 mr-1" />
                    Send Report to Principal
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
