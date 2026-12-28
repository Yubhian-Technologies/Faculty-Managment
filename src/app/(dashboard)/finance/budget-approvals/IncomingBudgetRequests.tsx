"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, CheckCircle, XCircle, RotateCcw, Building2, RefreshCw, AlertTriangle, Flag, Search } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { BudgetCategorySection, BudgetTotalsSummary } from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { fetchWithSessionRefresh } from "@/lib/auth/refreshClientSession";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { toast } from "@/hooks/useToast";
import { formatCurrency, formatDate } from "@/lib/utils";
import { budgetRequestTotal, type BudgetRequest } from "@/types";

type Row = BudgetRequest & { collegeId: string; collegeName: string };

function defaultFiscalYear(): string {
  const d = new Date();
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; // FY starts April
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function IncomingBudgetRequests({ onCountChange }: { onCountChange?: (count: number) => void } = {}) {
  const [requests, setRequests] = useState<Row[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [mode, setMode] = useState<"idle" | "approve" | "reject" | "return" | "reconsider">("idle");
  const [fiscalYear, setFiscalYear] = useState(defaultFiscalYear());
  const [remarks, setRemarks] = useState("");
  // Items left unticked ("not approved") land here awaiting a per-item reason -
  // ticked items need no entry at all, since ticked == approved is the default.
  // itemId -> "title (category)"
  const [flaggedItems, setFlaggedItems] = useState<Record<string, string>>({});
  // itemId -> Finance's reason that specific item can't be approved as-is.
  const [itemReasons, setItemReasons] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [collegeFilter, setCollegeFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "NORMAL" | "EMERGENCY">("ALL");

  const colleges = useMemo(
    () => Array.from(new Set(requests.map((r) => r.collegeName).filter(Boolean))).sort(),
    [requests]
  );

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (collegeFilter !== "ALL" && r.collegeName !== collegeFilter) return false;
      if (typeFilter === "EMERGENCY" && !r.isEmergency) return false;
      if (typeFilter === "NORMAL" && r.isEmergency) return false;
      if (q) {
        const hay = `${r.department} ${r.title} ${r.collegeName} ${r.hodName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, collegeFilter, typeFilter, search]);

  const hasFilters = search.trim() !== "" || collegeFilter !== "ALL" || typeFilter !== "ALL";

  async function load(isCancelled?: () => boolean) {
    setIsLoading(true);
    try {
      // FINANCE is a GLOBAL role overseeing every college - this must fan out
      // across all of them, not just whichever college happens to be the
      // sidebar's currently "selected" one (see /api/finance/budget-requests/overview).
      const r = await fetchWithSessionRefresh("/api/finance/budget-requests/overview?status=L1_FROZEN");
      if (isCancelled?.()) return;
      const d = (await r.json()) as { requests?: Row[]; error?: string };
      if (isCancelled?.()) return;
      if (!r.ok) throw new Error(d.error ?? `Request failed (${r.status})`);
      const sorted = [...(d.requests ?? [])].sort(
        (a, b) => new Date(a.requestDate).getTime() - new Date(b.requestDate).getTime()
      );
      setRequests(sorted);
      onCountChange?.(sorted.length);
    } catch (err) {
      if (isCancelled?.()) return;
      toast({ variant: "destructive", title: "Unable to load incoming budget requests", description: err instanceof Error ? err.message : undefined });
    } finally {
      if (!isCancelled?.()) setIsLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => { await load(() => cancelled); })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- run on mount

  function resetAction(preferredFiscalYear?: string) {
    setMode("idle");
    setFiscalYear(preferredFiscalYear?.trim() || defaultFiscalYear());
    setRemarks("");
    setFlaggedItems({});
    setItemReasons({});
  }

  function toggleFlag(itemId: string, label: string) {
    setFlaggedItems((prev) => {
      const next = { ...prev };
      if (next[itemId]) delete next[itemId];
      else next[itemId] = label;
      return next;
    });
    // Un-ticking back to "approved" drops any reason that was attached.
    setItemReasons((prev) => {
      if (!(itemId in prev)) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }

  function setItemReason(itemId: string, reason: string) {
    setItemReasons((prev) => ({ ...prev, [itemId]: reason }));
  }

  const allFlaggedItemsHaveReasons = Object.keys(flaggedItems).every((id) => itemReasons[id]?.trim());

  function reconsiderRemarks(): string {
    return Object.entries(flaggedItems)
      .map(([itemId, label]) => `${label}: ${itemReasons[itemId]?.trim() || "(no reason provided)"}`)
      .join("\n");
  }

  async function act(request: Row, action: "APPROVE" | "REJECT" | "RETURN", remarksOverride?: string) {
    const effectiveRemarks = remarksOverride ?? remarks;
    if (action === "APPROVE" && !fiscalYear.trim()) {
      toast({ variant: "destructive", title: "Financial year is required" });
      return;
    }
    if ((action === "REJECT" || action === "RETURN") && !effectiveRemarks.trim()) {
      toast({ variant: "destructive", title: "Remarks are required" });
      return;
    }
    setActingId(request.id);
    try {
      // Target this request's own college explicitly - it may not be whichever
      // college the sidebar currently has "selected" (see load() above).
      const res = await fetchWithSessionRefresh(`/api/college/budget-requests/${request.id}?collegeId=${encodeURIComponent(request.collegeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          fiscalYear: action === "APPROVE" ? fiscalYear.trim() : undefined,
          remarks: effectiveRemarks.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({
        variant: "success",
        title: action === "APPROVE" ? "Budget created from request" : action === "REJECT" ? "Request rejected" : request.isEmergency ? "Request returned to requester" : "Request returned to HOD",
      });
      setExpandedId(null);
      resetAction();
      void load();
    } catch (err) {
      toast({ variant: "destructive", title: "Action failed", description: err instanceof Error ? err.message : undefined });
    } finally {
      setActingId(null);
    }
  }

  const refreshButton = (
    <div className="flex justify-end">
      <Button variant="outline" size="sm" onClick={() => void load()} loading={isLoading}>
        <RefreshCw className="h-3.5 w-3.5 mr-1" />
        Refresh
      </Button>
    </div>
  );

  if (isLoading) {
    return (
      <div className="space-y-3">
        {refreshButton}
        {[1, 2].map((i) => <CardSkeleton key={i} />)}
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <div className="space-y-3">
        {refreshButton}
        <EmptyState
          title="No requests awaiting Finance"
          description="Budget requests verified by a Principal (Level 1 freeze) will appear here."
          icon={<Building2 className="h-8 w-8" />}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search department, title, college..."
              className="pl-8 h-9 text-xs"
            />
          </div>
          {colleges.length > 1 && (
            <Select value={collegeFilter} onValueChange={setCollegeFilter}>
              <SelectTrigger className="w-48 h-9 text-xs">
                <SelectValue placeholder="All Colleges" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Colleges</SelectItem>
                {colleges.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as "ALL" | "NORMAL" | "EMERGENCY")}>
            <SelectTrigger className="w-40 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Requests</SelectItem>
              <SelectItem value="NORMAL">Normal Budget</SelectItem>
              <SelectItem value="EMERGENCY">Emergency Only</SelectItem>
            </SelectContent>
          </Select>
          {hasFilters && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-9 text-xs"
              onClick={() => {
                setSearch("");
                setCollegeFilter("ALL");
                setTypeFilter("ALL");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Reset
            </Button>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} loading={isLoading}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          Refresh
        </Button>
      </div>

      {filteredRequests.length === 0 ? (
        <EmptyState
          title="No requests match your filters"
          description="Try clearing the search or filter selections."
          icon={<Building2 className="h-8 w-8" />}
        />
      ) : (
      filteredRequests.map((item) => {
        const isExpanded = expandedId === item.id;
        const isActingThis = actingId === item.id;

        return (
          <Card key={item.id}>
            <CardHeader
              className="pb-3 cursor-pointer"
              onClick={() => {
                resetAction(isExpanded ? undefined : item.academicYear);
                setExpandedId(isExpanded ? null : item.id);
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="font-semibold text-sm">{item.department}</span>
                    <Badge variant="secondary" className="text-xs">{formatCurrency(budgetRequestTotal(item))}</Badge>
                    {item.isEmergency && (
                      <Badge variant="destructive" className="text-xs gap-1">
                        <AlertTriangle className="h-3 w-3" />
                        Emergency · {item.emergencyType === "GOODS" ? "Goods" : "Non-Goods"}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{item.title} · FY {item.academicYear} · {item.collegeName}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <BudgetHistoryButton request={item} />
                  <Badge variant="outline" className="text-xs bg-blue-100 text-blue-800 border-blue-200">
                    Level 1 Freeze
                  </Badge>
                  {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                </div>
              </div>
            </CardHeader>

            {isExpanded && (
              <CardContent className="pt-0 space-y-3">
                <p className="text-xs text-muted-foreground">
                  Requested by {item.hodName}, verified by Principal on {formatDate(item.updatedAt)}
                </p>
                {(() => {
                  const tpl = getBudgetTemplateForUnit(item.unitRole);
                  return (
                    <>
                      {(tpl.hasIncome || (item.income ?? []).length > 0) && (
                        <BudgetCategorySection
                          label="Income (Projected Revenue — Informational Only)"
                          categories={tpl.incomeCategories}
                          subCategoriesMap={tpl.subCategories}
                          groups={item.income ?? []}
                          readOnly
                        />
                      )}
                      <BudgetCategorySection
                        label="Non Recurring"
                        categories={tpl.nonRecurringCategories}
                        subCategoriesMap={tpl.subCategories}
                        groups={item.nonRecurring}
                        readOnly
                        selectable
                        selectedIds={new Set(Object.keys(flaggedItems))}
                        onToggleItem={toggleFlag}
                        itemReasons={itemReasons}
                        onReasonChange={setItemReason}
                      />
                      <BudgetCategorySection
                        label="Recurring"
                        categories={tpl.recurringCategories}
                        subCategoriesMap={tpl.subCategories}
                        groups={item.recurring}
                        readOnly
                        selectable
                        selectedIds={new Set(Object.keys(flaggedItems))}
                        onToggleItem={toggleFlag}
                        itemReasons={itemReasons}
                        onReasonChange={setItemReason}
                      />
                      <BudgetTotalsSummary
                        income={item.income}
                        isCollegeOffice={tpl.isCollegeOfficeTemplate}
                        nonRecurring={item.nonRecurring}
                        recurring={item.recurring}
                      />
                    </>
                  );
                })()}

                {mode === "idle" && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t">
                    <Button
                      size="sm"
                      className="bg-green-600 hover:bg-green-700 text-white"
                      disabled={actingId !== null}
                      onClick={() => {
                        setFiscalYear(item.academicYear?.trim() || defaultFiscalYear());
                        setMode("approve");
                      }}
                    >
                      <CheckCircle className="h-3.5 w-3.5 mr-1" />
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-orange-300 text-orange-700 hover:bg-orange-50"
                      disabled={actingId !== null}
                      onClick={() => setMode("return")}
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1" />
                      Return for Correction
                    </Button>
                    {Object.keys(flaggedItems).length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-red-400 text-red-700 hover:bg-red-50"
                        disabled={actingId !== null}
                        onClick={() => setMode("reconsider")}
                      >
                        <Flag className="h-3.5 w-3.5 mr-1" />
                        Return Items Not Approved ({Object.keys(flaggedItems).length})
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={actingId !== null}
                      onClick={() => setMode("reject")}
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1" />
                      Reject
                    </Button>
                  </div>
                )}

                {mode === "approve" && (
                  <div className="space-y-2 rounded-md border border-green-300/60 bg-green-50 p-3 pt-2 border-t">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-green-950">Confirm Budget Approval</span>
                      <span className="font-semibold text-green-900">
                        Grand Total: {formatCurrency(budgetRequestTotal(item))}
                      </span>
                    </div>
                    <Label className="text-sm font-medium">Financial Year</Label>
                    <Input
                      value={fiscalYear}
                      onChange={(e) => setFiscalYear(e.target.value)}
                      placeholder="2026-27"
                      disabled={isActingThis}
                      className="bg-background"
                    />
                    <div className="flex gap-2">
                      <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white" loading={isActingThis} onClick={() => void act(item, "APPROVE")}>
                        Confirm Approve
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => resetAction(item.academicYear)} disabled={isActingThis}>Cancel</Button>
                    </div>
                  </div>
                )}

                {mode === "reconsider" && (
                  <div className="space-y-3 rounded-md border border-red-300/60 bg-red-50 p-3 pt-2 border-t">
                    <div className="space-y-1.5">
                      <Label className="text-sm font-medium text-red-800">Items not approved</Label>
                      <div className="space-y-1.5 rounded-md border bg-background p-2">
                        {Object.keys(flaggedItems).length === 0 ? (
                          <p className="text-xs text-muted-foreground">No items are unselected. Unselect items above first.</p>
                        ) : (
                          Object.entries(flaggedItems).map(([itemId, label]) => (
                            <div key={itemId} className="text-sm space-y-0.5">
                              <p className="font-medium">{label}</p>
                              <p className={`text-xs ${itemReasons[itemId]?.trim() ? "text-muted-foreground" : "text-destructive"}`}>
                                {itemReasons[itemId]?.trim() || "No reason added yet - click \"Add Reason\" on this item above."}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className="bg-red-600 hover:bg-red-700 text-white"
                        loading={isActingThis}
                        disabled={Object.keys(flaggedItems).length === 0 || !allFlaggedItemsHaveReasons}
                        onClick={() => void act(item, "RETURN", reconsiderRemarks())}
                      >
                        {item.isEmergency ? "Send Back to Requester" : "Send Back to HOD"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => resetAction(item.academicYear)} disabled={isActingThis}>Cancel</Button>
                    </div>
                  </div>
                )}

                {(mode === "reject" || mode === "return") && (
                  <div className={`space-y-2 rounded-md border p-3 pt-2 border-t ${mode === "reject" ? "border-red-300/60 bg-red-50" : "border-orange-300/60 bg-orange-50"}`}>
                    <Label className="text-sm font-medium">Remarks</Label>
                    <Textarea
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      placeholder="What needs to change, or why is this rejected?"
                      rows={2}
                      disabled={isActingThis}
                      className="resize-none text-sm bg-background"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className={mode === "reject" ? "bg-red-600 hover:bg-red-700 text-white" : "bg-orange-600 hover:bg-orange-700 text-white"}
                        loading={isActingThis}
                        onClick={() => void act(item, mode === "reject" ? "REJECT" : "RETURN")}
                      >
                        Confirm {mode === "reject" ? "Reject" : "Return"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => resetAction(item.academicYear)} disabled={isActingThis}>Cancel</Button>
                    </div>
                  </div>
                )}
              </CardContent>
            )}
          </Card>
        );
      })
      )}
    </div>
  );
}
