"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import { IndentHistoryTimeline } from "@/components/shared/indent/IndentHistoryTimeline";
import { EmergencyBudgetRequests } from "@/components/management/EmergencyBudgetRequests";
import {
  EmergencyIndentBadge,
  EmergencyIndentReasonCard,
  isEmergencyIndentRequest,
} from "@/components/shared/indent/EmergencyIndentBanner";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  INDENT_REQUEST_TYPE_LABELS,
  indentItemsTotal,
  type College,
  type IndentRequest,
} from "@/types";

type OverviewIndent = IndentRequest & {
  collegeName: string;
  locationId: string;
  locationName: string;
};

type TabFilter = "PENDING" | "APPROVED" | "RETURNED_REJECTED" | "ALL";

type SectionKey = "HOD_INDENTS" | "PRINCIPAL_BUDGETS";

export default function ManagementEmergencyIndentsPage() {
  const [section, setSection] = useState<SectionKey>("HOD_INDENTS");
  const [principalPendingCount, setPrincipalPendingCount] = useState<number | null>(null);
  const [requests, setRequests] = useState<OverviewIndent[]>([]);
  const [colleges, setColleges] = useState<College[]>([]);
  const [collegeId, setCollegeId] = useState<string>("ALL");
  const [tab, setTab] = useState<TabFilter>("PENDING");
  const [isLoading, setIsLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const [actingId, setActingId] = useState<string | null>(null);
  const [reviewMode, setReviewMode] = useState<{ id: string; mode: "return" | "reject" } | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState("");

  useEffect(() => {
    fetch("/api/management/colleges")
      .then((r) => r.json() as Promise<{ colleges: College[] }>)
      .then((d) => setColleges(d.colleges ?? []))
      .catch(() => {});
    fetch("/api/management/emergency-budget-requests")
      .then((r) => r.json() as Promise<{ requests?: unknown[] }>)
      .then((d) => setPrincipalPendingCount((d.requests ?? []).length))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (collegeId !== "ALL") params.set("collegeId", collegeId);
        const res = await fetch(`/api/purchase/indents/overview?${params.toString()}`);
        const data = (await res.json()) as { indents?: OverviewIndent[] };
        if (!cancelled) {
          setRequests((data.indents ?? []).filter((r) => isEmergencyIndentRequest(r)));
        }
      } catch {
        if (!cancelled) {
          toast({ variant: "destructive", title: "Unable to load emergency indents" });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [collegeId, refreshKey]);

  const counts = useMemo(() => {
    const pending = requests.filter((r) => r.status === "PENDING_MANAGEMENT_APPROVAL").length;
    const approved = requests.filter((r) => !!r.managementApprovedAt).length;
    const returnedRejected = requests.filter(
      (r) =>
        r.status === "MANAGEMENT_REJECTED" ||
        (r.status === "RETURNED_TO_PRINCIPAL" &&
          (r.history ?? []).some((h) => h.byRole === "MANAGEMENT"))
    ).length;
    return { pending, approved, returnedRejected, all: requests.length };
  }, [requests]);

  const displayed = useMemo(() => {
    if (tab === "PENDING") {
      return requests.filter((r) => r.status === "PENDING_MANAGEMENT_APPROVAL");
    }
    if (tab === "APPROVED") {
      return requests.filter((r) => !!r.managementApprovedAt);
    }
    if (tab === "RETURNED_REJECTED") {
      return requests.filter(
        (r) =>
          r.status === "MANAGEMENT_REJECTED" ||
          (r.status === "RETURNED_TO_PRINCIPAL" &&
            (r.history ?? []).some((h) => h.byRole === "MANAGEMENT"))
      );
    }
    return requests;
  }, [requests, tab]);

  async function actOnEmergencyIndent(
    item: OverviewIndent,
    action: "APPROVE" | "RETURN" | "REJECT",
    remarks?: string
  ) {
    setActingId(item.id);
    try {
      const res = await fetch(
        `/api/college/indent-requests/${item.id}?collegeId=${encodeURIComponent(item.collegeId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...(remarks ? { remarks } : {}) }),
        }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({
        variant: "success",
        title:
          action === "APPROVE"
            ? item.requestType === "GOODS"
              ? "Approved & sent to Purchase Dept"
              : "Approved & sent to Finance"
            : action === "RETURN"
              ? "Returned to Principal / VP"
              : "Emergency indent rejected",
      });
      setReviewMode(null);
      setReviewRemarks("");
      setIsLoading(true);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Action failed",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Emergency Requests"
        description="Review and approve Emergency Budget Indents (HOD) and Emergency Budget Requests (Principal / VP) across all colleges."
        actions={
          section === "HOD_INDENTS" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsLoading(true);
                setRefreshKey((k) => k + 1);
              }}
              loading={isLoading}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              Refresh
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/50 p-1.5 w-fit">
        <Button
          type="button"
          size="sm"
          variant={section === "HOD_INDENTS" ? "default" : "ghost"}
          onClick={() => setSection("HOD_INDENTS")}
          className="gap-1.5"
        >
          <span>Emergency Indents (HOD)</span>
          {counts.pending > 0 && (
            <Badge variant={section === "HOD_INDENTS" ? "secondary" : "destructive"} className="text-[10px] px-1.5 py-0 h-4">
              {counts.pending}
            </Badge>
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={section === "PRINCIPAL_BUDGETS" ? "default" : "ghost"}
          onClick={() => setSection("PRINCIPAL_BUDGETS")}
          className="gap-1.5"
        >
          <span>Principal / VP Budget Requests</span>
          {(principalPendingCount ?? 0) > 0 && (
            <Badge variant={section === "PRINCIPAL_BUDGETS" ? "secondary" : "destructive"} className="text-[10px] px-1.5 py-0 h-4">
              {principalPendingCount}
            </Badge>
          )}
        </Button>
      </div>

      {section === "HOD_INDENTS" && (principalPendingCount ?? 0) > 0 && (
        <Card className="border-amber-300 bg-amber-50/60">
          <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <span className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              {principalPendingCount} Emergency Budget Request(s) raised by Principal / VP are also waiting for your approval.
            </span>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setSection("PRINCIPAL_BUDGETS")}>
              Review Principal Requests
            </Button>
          </CardContent>
        </Card>
      )}

      {section === "PRINCIPAL_BUDGETS" ? (
        <EmergencyBudgetRequests onCountChange={setPrincipalPendingCount} />
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={tab === "PENDING" ? "default" : "outline"} onClick={() => setTab("PENDING")}>
            Pending Approval ({counts.pending})
          </Button>
          <Button size="sm" variant={tab === "APPROVED" ? "default" : "outline"} onClick={() => setTab("APPROVED")}>
            Approved ({counts.approved})
          </Button>
          <Button
            size="sm"
            variant={tab === "RETURNED_REJECTED" ? "default" : "outline"}
            onClick={() => setTab("RETURNED_REJECTED")}
          >
            Returned / Rejected ({counts.returnedRejected})
          </Button>
          <Button size="sm" variant={tab === "ALL" ? "default" : "outline"} onClick={() => setTab("ALL")}>
            All Emergency ({counts.all})
          </Button>
        </div>

        <Select
          value={collegeId}
          onValueChange={(v) => {
            setCollegeId(v);
            setIsLoading(true);
          }}
        >
          <SelectTrigger className="sm:w-56">
            <SelectValue placeholder="All Colleges" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Colleges</SelectItem>
            {colleges.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : displayed.length === 0 ? (
        <EmptyState
          title="No emergency indents in this view"
          description="Emergency Budget Indents accepted by Principals / Vice Principals will appear here for your approval."
          icon={<ClipboardList className="h-8 w-8" />}
        />
      ) : (
        <div className="space-y-4">
          {displayed.map((item) => {
            const isPending = item.status === "PENDING_MANAGEMENT_APPROVAL";
            const isActingThis = actingId === item.id;
            const isModeThis = reviewMode?.id === item.id ? reviewMode.mode : null;

            return (
              <Card key={item.id} className={isPending ? "border-red-300 bg-red-50/20" : undefined}>
                <CardHeader className="pb-3">
                  <div className="mb-1.5">
                    <EmergencyIndentBadge isEmergency />
                  </div>
                  <CardTitle className="text-base flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{item.title}</span>
                      <Badge variant="outline" className="text-xs">
                        {INDENT_REQUEST_TYPE_LABELS[item.requestType]}
                      </Badge>
                    </div>
                    <IndentStatusBadge status={item.status} />
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {item.collegeName} · {item.department} · Raised by {item.hodName} on {formatDate(item.createdAt)} · Est. {formatCurrency(indentItemsTotal(item.items))}
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  <EmergencyIndentReasonCard request={item} />
                  <IndentItemsTable items={item.items} readOnly />

                  {isPending &&
                    (!isModeThis ? (
                      <div className="flex flex-wrap gap-2 pt-2 border-t">
                        <Button
                          size="sm"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white"
                          disabled={actingId !== null}
                          loading={isActingThis}
                          onClick={() => void actOnEmergencyIndent(item, "APPROVE")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                          {item.requestType === "GOODS"
                            ? "Approve & Send to Purchase Dept"
                            : "Approve & Send to Finance"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-orange-300 text-orange-700 hover:bg-orange-50"
                          disabled={actingId !== null}
                          onClick={() => {
                            setReviewRemarks("");
                            setReviewMode({ id: item.id, mode: "return" });
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5 mr-1" />
                          Return to Principal / VP
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={actingId !== null}
                          onClick={() => {
                            setReviewRemarks("");
                            setReviewMode({ id: item.id, mode: "reject" });
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1" />
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <div
                        className={`space-y-2 rounded-md border p-3 ${
                          isModeThis === "reject" ? "border-red-300 bg-red-50" : "border-orange-300 bg-orange-50"
                        }`}
                      >
                        <Label className="text-xs font-medium">
                          {isModeThis === "reject" ? "Rejection Reason *" : "Reason for Returning to Principal / VP *"}
                        </Label>
                        <Textarea
                          value={reviewRemarks}
                          onChange={(e) => setReviewRemarks(e.target.value)}
                          placeholder="Write clear remarks..."
                          rows={2}
                          disabled={isActingThis}
                          className="bg-background text-sm"
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant={isModeThis === "reject" ? "destructive" : "default"}
                            loading={isActingThis}
                            onClick={() => {
                              if (!reviewRemarks.trim()) {
                                toast({ variant: "destructive", title: "Remarks are required" });
                                return;
                              }
                              void actOnEmergencyIndent(
                                item,
                                isModeThis === "reject" ? "REJECT" : "RETURN",
                                reviewRemarks.trim()
                              );
                            }}
                          >
                            Confirm {isModeThis === "reject" ? "Reject" : "Return"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isActingThis}
                            onClick={() => {
                              setReviewMode(null);
                              setReviewRemarks("");
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ))}

                  {!isPending && item.history?.length > 0 && (
                    <div className="pt-2 border-t space-y-2">
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Steps</p>
                      <IndentHistoryTimeline history={item.history} />
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
