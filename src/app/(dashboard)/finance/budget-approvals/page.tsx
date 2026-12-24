"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, ClipboardCheck, Building2, AlertTriangle, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ApprovalWorkflowList } from "@/components/finance/ApprovalWorkflowList";
import { IncomingBudgetRequests } from "./IncomingBudgetRequests";
import { EmergencyReportUpload } from "./EmergencyReportUpload";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { fetchWithSessionRefresh } from "@/lib/auth/refreshClientSession";
import { cn, formatCurrency, formatDate, toDate } from "@/lib/utils";
import type { BudgetRequest, FinanceBudgetRequest } from "@/types";

type Row = FinanceBudgetRequest & { id: string; status: string };
type SectionKey = "incoming" | "emergency" | "manual";

export default function FinanceBudgetApprovalsPage() {
  const router = useRouter();
  const [section, setSection] = useState<SectionKey>("incoming");
  const [requests, setRequests] = useState<Row[]>([]);
  const [incomingCount, setIncomingCount] = useState<number | null>(null);
  const [emergencyPendingCount, setEmergencyPendingCount] = useState<number | null>(null);
  const [manualStatusFilter, setManualStatusFilter] = useState<string>("ALL");
  const [isLoading, setIsLoading] = useState(true);

  function loadManual() {
    setIsLoading(true);
    collegeFetch("/api/college/finance-budget-requests")
      .then((r) => r.json() as Promise<{ requests: Row[] }>)
      .then((d) => {
        const sorted = [...(d.requests ?? [])].sort(
          (a, b) => (toDate(a.createdAt)?.getTime() ?? 0) - (toDate(b.createdAt)?.getTime() ?? 0)
        );
        setRequests(sorted);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load budget requests" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => {
    let cancelled = false;
    loadManual();
    // Pre-fetch only the Emergency Reports badge count on mount; Incoming from Departments
    // is already mounted by default and reports its own count via onCountChange.
    void fetchWithSessionRefresh("/api/finance/budget-requests/overview?status=FINANCE_APPROVED&isEmergency=true")
      .then((r) => (r.ok ? (r.json() as Promise<{ requests?: BudgetRequest[] }>) : null))
      .then((d) => {
        if (cancelled || !d) return;
        const nonGoods = (d.requests ?? []).filter((r) => r.emergencyType === "NON_GOODS");
        setEmergencyPendingCount(nonGoods.filter((r) => !r.reportFileUrl).length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const manualPendingCount = useMemo(
    () => requests.filter((r) => r.status === "PENDING").length,
    [requests]
  );

  const filteredManual = useMemo(
    () => (manualStatusFilter === "ALL" ? requests : requests.filter((r) => r.status === manualStatusFilter)),
    [requests, manualStatusFilter]
  );

  const sections: Array<{
    key: SectionKey;
    label: string;
    cardLabel: string;
    count: number | null;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    accentClass: string;
  }> = [
    {
      key: "incoming",
      label: "Incoming from Departments",
      cardLabel: "Pending from Departments (L1 Verified)",
      count: incomingCount,
      description: "Requests submitted by HODs and verified by Principals (Level 1). Approving a request creates the department budget.",
      icon: Building2,
      accentClass: "text-blue-600",
    },
    {
      key: "emergency",
      label: "Emergency Reports",
      cardLabel: "Pending Non-Goods Emergency Reports",
      count: emergencyPendingCount,
      description: "Approved emergency requests for non-goods. Upload and send a completion report to the requesting Principal or Vice Principal.",
      icon: AlertTriangle,
      accentClass: "text-amber-600",
    },
    {
      key: "manual",
      label: "Manually Logged Requests",
      cardLabel: "Pending Manually Logged Requests",
      count: isLoading ? null : manualPendingCount,
      description: "Direct budget requests manually logged by Finance.",
      icon: FileText,
      accentClass: "text-yellow-600",
    },
  ];

  const activeMeta = sections.find((s) => s.key === section)!;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget Approvals"
        description="Review, approve, reject or return department budget requests."
        actions={
          <Button onClick={() => router.push("/finance/budget-approvals/new")}>
            <Plus className="h-4 w-4 mr-1" />
            Log Request
          </Button>
        }
      />

      {/* Clickable summary cards act as quick section switches */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {sections.map((s) => {
          const isActive = section === s.key;
          return (
            <Card
              key={s.key}
              role="button"
              tabIndex={0}
              onClick={() => setSection(s.key)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSection(s.key);
                }
              }}
              className={cn(
                "cursor-pointer transition-all duration-200 hover:shadow-sm",
                isActive ? "border-primary ring-1 ring-primary/30 bg-primary/[0.02]" : "hover:border-muted-foreground/30"
              )}
            >
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-muted-foreground">{s.cardLabel}</p>
                  <p className={cn("text-2xl font-bold mt-1", s.accentClass)}>
                    {s.count === null ? "…" : s.count}
                  </p>
                </div>
                <div
                  className={cn(
                    "h-9 w-9 rounded-lg flex items-center justify-center shrink-0 transition-colors",
                    isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}
                >
                  <s.icon className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Smooth segmented filter tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border bg-muted/50 p-1.5">
          {sections.map((s) => {
            const isActive = section === s.key;
            return (
              <Button
                key={s.key}
                type="button"
                size="sm"
                variant={isActive ? "default" : "ghost"}
                onClick={() => setSection(s.key)}
                className="gap-1.5 transition-all duration-200"
              >
                <s.icon className="h-3.5 w-3.5" />
                <span>{s.label}</span>
                {s.count !== null && s.count > 0 && (
                  <Badge
                    variant={isActive ? "secondary" : "destructive"}
                    className="text-[10px] px-1.5 py-0 h-4"
                  >
                    {s.count}
                  </Badge>
                )}
              </Button>
            );
          })}
        </div>

        {section === "manual" && (
          <Select value={manualStatusFilter} onValueChange={setManualStatusFilter}>
            <SelectTrigger className="w-44 h-9 text-xs">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="PENDING">Pending</SelectItem>
              <SelectItem value="APPROVED">Approved</SelectItem>
              <SelectItem value="RETURNED">Returned</SelectItem>
              <SelectItem value="REJECTED">Rejected</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Only the selected section displays below */}
      <div key={section} className="space-y-3 animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
        <div>
          <h2 className="text-base font-semibold">{activeMeta.label}</h2>
          <p className="text-sm text-muted-foreground">{activeMeta.description}</p>
        </div>

        {section === "incoming" && <IncomingBudgetRequests onCountChange={setIncomingCount} />}

        {section === "emergency" && <EmergencyReportUpload onCountChange={setEmergencyPendingCount} />}

        {section === "manual" && (
          <ApprovalWorkflowList
            items={filteredManual}
            isLoading={isLoading}
            patchUrl={(item) => `/api/college/finance-budget-requests/${item.id}`}
            onChanged={loadManual}
            emptyTitle="No budget requests"
            emptyDescription={
              manualStatusFilter === "ALL"
                ? "Log a budget request received from a department to start the approval workflow."
                : "No manually logged requests match the selected status filter."
            }
            icon={<ClipboardCheck className="h-8 w-8" />}
            renderSummary={(item) => (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="font-semibold text-sm">{item.department}</span>
                  <Badge variant="secondary" className="text-xs">{formatCurrency(item.requestedAmount)}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{item.purpose}</p>
              </div>
            )}
            renderDetails={(item) => (
              <div className="text-sm space-y-2 pt-1">
                {item.justification && (
                  <div>
                    <span className="text-xs uppercase tracking-wide text-muted-foreground">Justification</span>
                    <p className="mt-1 rounded bg-muted/40 p-2">{item.justification}</p>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">Logged by {item.loggedByName} on {formatDate(item.createdAt)}</p>
                {item.financeRemarks && (
                  <div>
                    <span className="text-xs uppercase tracking-wide text-muted-foreground">Finance Remarks</span>
                    <p className="mt-1 rounded bg-muted/40 p-2">{item.financeRemarks}</p>
                  </div>
                )}
              </div>
            )}
          />
        )}
      </div>
    </div>
  );
}
