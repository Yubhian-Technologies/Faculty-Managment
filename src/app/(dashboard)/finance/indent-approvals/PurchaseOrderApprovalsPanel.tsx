"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, Building2, CheckCircle, ChevronDown, ChevronUp, FileText, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PurchaseOrderDetailsCard } from "@/components/shared/indent/PurchaseOrderDetailsCard";
import { toast } from "@/hooks/useToast";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { useAuthStore } from "@/store/authStore";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

type PoOverviewItem = IndentRequest & { collegeName?: string };

export function PurchaseOrderApprovalsPanel({
  scope,
  collegeId,
}: {
  scope: "COLLEGE" | "ALL" | "LOCATION";
  collegeId: string | null;
}) {
  const setSelectedCollegeId = useAuthStore((s) => s.setSelectedCollegeId);
  const [items, setItems] = useState<PoOverviewItem[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);

  const actionable = scope === "COLLEGE";

  const load = useCallback(async () => {
    try {
      if (scope !== "COLLEGE") {
        const res = await fetch("/api/purchase/indents/overview?status=PO_PENDING_FINANCE");
        if (!res.ok) return;
        const data = (await res.json()) as { indents?: PoOverviewItem[] };
        setItems(data.indents ?? []);
      } else {
        if (!collegeId) {
          setItems([]);
          return;
        }
        const res = await collegeFetch("/api/college/indent-requests?status=PO_PENDING_FINANCE");
        if (!res.ok) return;
        const data = (await res.json()) as { requests?: PoOverviewItem[] };
        setItems(data.requests ?? []);
      }
    } catch {
      /* non-fatal */
    }
  }, [scope, collegeId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(item: PoOverviewItem, action: "APPROVE_PO" | "RETURN_PO") {
    if (action === "RETURN_PO" && !remarks.trim()) {
      toast({ variant: "destructive", title: "Enter the reason for returning the Purchase Order" });
      return;
    }
    setActingId(item.id);
    try {
      const res = await collegeFetch(`/api/college/indent-requests/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Action failed");
      }
      toast({
        variant: "success",
        title:
          action === "APPROVE_PO"
            ? "Purchase Order accepted — Gate Pass unlocked for Purchase Dept & PO shared with HOD / Principal"
            : "Purchase Order returned to Purchase Dept",
      });
      setReturningId(null);
      setRemarks("");
      setExpandedId(null);
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to process Purchase Order",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActingId(null);
    }
  }

  if (items.length === 0) return null;

  return (
    <div className="space-y-3 pt-4 border-t">
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-sky-600" />
        <h2 className="text-base font-semibold">Purchase Orders Awaiting Finance Acceptance</h2>
        <Badge variant="secondary" className="text-xs">{items.length}</Badge>
      </div>

      <div className="space-y-3">
        {items.map((item) => {
          const isExpanded = expandedId === item.id;
          const isActing = actingId === item.id;
          const po = item.purchaseOrder;

          return (
            <Card key={item.id} className="border-sky-200">
              <CardHeader
                className="pb-3 cursor-pointer"
                onClick={() => {
                  setReturningId(null);
                  setRemarks("");
                  setExpandedId(isExpanded ? null : item.id);
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="font-semibold text-sm">{item.department}</span>
                      {po && (
                        <Badge variant="secondary" className="text-xs">
                          Net Worth {formatCurrency(po.netWorth)}
                        </Badge>
                      )}
                      {po?.pqNoWithDate && (
                        <Badge variant="outline" className="text-xs">
                          {po.pqNoWithDate}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {item.title}
                      {!actionable && item.collegeName ? ` · ${item.collegeName}` : ""} · Submitted{" "}
                      {formatDate(item.poSubmittedAt ?? item.updatedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="text-xs bg-blue-100 text-blue-800 border-blue-200">
                      PO Pending Finance
                    </Badge>
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-muted-foreground" />
                    )}
                  </div>
                </div>
              </CardHeader>

              {isExpanded && (
                <CardContent className="pt-0 space-y-4">
                  <PurchaseOrderDetailsCard request={item} />

                  {!actionable && (
                    <div className="pt-2 border-t">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (item.collegeId) setSelectedCollegeId(item.collegeId);
                        }}
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5 mr-1" />
                        Switch to {item.collegeName ?? "College"} to act
                      </Button>
                    </div>
                  )}

                  {actionable && returningId !== item.id && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t">
                      <Button
                        size="sm"
                        className="bg-green-600 hover:bg-green-700 text-white"
                        disabled={actingId !== null}
                        loading={isActing}
                        onClick={() => void act(item, "APPROVE_PO")}
                      >
                        <CheckCircle className="h-3.5 w-3.5 mr-1" />
                        Accept PO (Unlock Gate Pass &amp; Share)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-orange-300 text-orange-700 hover:bg-orange-50"
                        disabled={actingId !== null}
                        onClick={() => setReturningId(item.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" />
                        Return PO to Purchase Dept
                      </Button>
                    </div>
                  )}

                  {actionable && returningId === item.id && (
                    <div className="space-y-2 rounded-md border border-orange-300/60 bg-orange-50 p-3">
                      <Label className="text-sm font-medium">Reason for Returning Purchase Order *</Label>
                      <Textarea
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="Describe what needs correction in the Purchase Order..."
                        rows={2}
                        disabled={isActing}
                        className="resize-none text-sm bg-background"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          className="bg-orange-600 hover:bg-orange-700 text-white"
                          loading={isActing}
                          onClick={() => void act(item, "RETURN_PO")}
                        >
                          Confirm Return PO
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isActing}
                          onClick={() => {
                            setReturningId(null);
                            setRemarks("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
