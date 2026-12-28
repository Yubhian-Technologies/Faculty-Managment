"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { GatePassView } from "@/lib/gatePasses/types";
import { dmy } from "@/lib/utils";
import { periodsText, timeRange } from "./format";
import { GatePassStatusBadge } from "./StatusBadge";

const STEP = 5;

/** The student's earlier passes, newest first. */
export function MyPasses({ passes, loading, error, onRetry }: { passes: GatePassView[]; loading: boolean; error: string | null; onRetry: () => void }) {
  const [count, setCount] = useState(STEP);
  return (
    <section className="space-y-3" aria-labelledby="gp-earlier">
      <h2 id="gp-earlier" className="text-lg font-semibold tracking-tight">Earlier Passes</h2>
      {loading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading gate passes">{[0, 1].map((i) => <div key={i} className="h-20 animate-shimmer rounded-xl border bg-muted" />)}</div>
      ) : error ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>Try Again</Button>
        </Card>
      ) : passes.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground" role="status">No earlier gate passes. Your requests and their results will be listed here.</Card>
      ) : (
        <>
          <Card className="divide-y">
            {passes.slice(0, count).map((p) => {
              const body = (
                <>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-medium" title={p.reason}>{p.reason}</p>
                    <p className="text-xs text-muted-foreground">{dmy(p.passDate)}, {p.periods?.length ? `${periodsText(p.periods.map((x) => x.period))}, ` : ""}{timeRange(p.fromTime, p.toTime)}</p>
                    {(p.status === "REJECTED" || p.status === "REVOKED") && p.remark && <p className="break-words text-xs text-muted-foreground">Remark: {p.remark}</p>}
                  </div>
                  <GatePassStatusBadge status={p.status} expired={p.isExpired} />
                </>
              );
              // A cancelled pass has nothing to show or use, so it does not open.
              return p.status === "CANCELLED"
                ? <div key={p.id} className="flex items-center gap-3 p-4 pr-11">{body}</div>
                : <Link key={p.id} href={`/student/gate-pass/${p.id}`} className="flex items-center gap-3 p-4 hover:bg-muted">{body}<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden /></Link>;
            })}
          </Card>
          {passes.length > count && <Button variant="outline" className="w-full sm:w-auto" onClick={() => setCount((n) => n + STEP * 2)}>Show More</Button>}
        </>
      )}
    </section>
  );
}
