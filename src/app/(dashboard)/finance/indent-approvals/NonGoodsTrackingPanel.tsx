"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { formatCurrency, formatDate } from "@/lib/utils";
import { indentItemsTotal, type IndentRequest } from "@/types";

const POST_APPROVAL_STATUSES = new Set([
  "APPROVED",
  "NOT_SATISFIED",
  "AWAITING_GRN",
  "GRN_PENDING_PRINCIPAL",
  "COMPLETED",
]);

export function NonGoodsTrackingPanel({ collegeId }: { collegeId?: string }) {
  const [items, setItems] = useState<IndentRequest[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!collegeId) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await collegeFetch("/api/college/indent-requests?requestType=NON_GOODS");
      if (!res.ok) return;
      const data = (await res.json()) as { requests: IndentRequest[] };
      setItems((data.requests ?? []).filter((r) => POST_APPROVAL_STATUSES.has(r.status)));
    } finally {
      setLoading(false);
    }
  }, [collegeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!collegeId || items.length === 0) return null;

  return (
    <div className="space-y-3 pt-4 border-t">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-base font-semibold">Non-Goods Work Satisfaction &amp; GRN Status</h2>
          <Badge variant="secondary" className="text-xs">{items.length}</Badge>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <div className="space-y-3">
        {items.map((item) => (
          <Card key={item.id}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">{item.title}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {item.department} · HOD: {item.hodName} · {formatCurrency(indentItemsTotal(item.items))} · Updated {formatDate(item.updatedAt)}
                  </p>
                </div>
                <IndentStatusBadge status={item.status} />
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {item.status === "NOT_SATISFIED" && item.notSatisfiedReason && (
                <div className="rounded-md border border-rose-300 bg-rose-50 p-2.5 text-xs text-rose-900 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <span className="font-semibold">Pending — HOD Marked Not Satisfied: </span>
                    {item.notSatisfiedReason}
                  </div>
                </div>
              )}
              {item.status === "COMPLETED" && (
                <div className="rounded-md border border-emerald-300 bg-emerald-50 p-2.5 text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    Work marked Satisfied and GRN #{item.grnNumber} accepted by {item.grnAcceptedByName ?? "Principal / VP"}.
                  </span>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Badge
                  variant="outline"
                  className={
                    item.status === "NOT_SATISFIED"
                      ? "border-rose-300 bg-rose-50 text-rose-800"
                      : item.satisfactionStatus === "SATISFIED"
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "text-muted-foreground"
                  }
                >
                  {item.status === "NOT_SATISFIED"
                    ? "Pending: Not Satisfied"
                    : item.satisfactionStatus === "SATISFIED"
                      ? "✓ Work Satisfied"
                      : "Pending: Work Completion"}
                </Badge>
                <Badge
                  variant="outline"
                  className={
                    item.status === "COMPLETED"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "text-muted-foreground"
                  }
                >
                  {item.status === "COMPLETED"
                    ? `✓ Completed (GRN #${item.grnNumber ?? ""})`
                    : item.grnNumber
                      ? `Pending: Principal GRN Acceptance (#${item.grnNumber})`
                      : "Pending: GRN"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
