"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { dmy } from "@/lib/utils";
import { fetchPasses } from "./api";
import { GatePassStatusBadge } from "./StatusBadge";

export function MyPasses() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["gate-passes", "mine"], queryFn: () => fetchPasses("mine") });

  if (isLoading) return <p className="text-sm text-muted-foreground" aria-busy="true">Loading gate passes...</p>;
  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
        {error instanceof Error ? error.message : "Unable to load gate passes."}{" "}
        <button type="button" className="underline" onClick={() => refetch()}>Try again</button>
      </div>
    );
  }
  if (!data?.length) return <p className="rounded-xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground" role="status">No gate passes yet.</p>;

  return (
    <ul className="space-y-2">
      {data.map((p) => p.status === "CANCELLED" ? (
        // A withdrawn pass has nothing to show or use, so it does not open.
        <li key={p.id}>
          <div className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4 opacity-80">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{p.reason}</p>
              <p className="text-xs text-muted-foreground">Gate pass cancelled - {dmy(p.passDate)}, {p.fromTime} to {p.toTime}</p>
            </div>
            <GatePassStatusBadge status={p.status} expired={p.isExpired} />
          </div>
        </li>
      ) : (
        <li key={p.id}>
          <Link href={`/student/gate-pass/${p.id}`} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4 hover:bg-muted/40">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{p.reason}</p>
              <p className="text-xs text-muted-foreground">{dmy(p.passDate)}, {p.fromTime} to {p.toTime}{p.periods?.length ? ` (P${p.periods[0].period}${p.periods.length > 1 ? `-P${p.periods[p.periods.length - 1].period}` : ""})` : ""}{p.passNumber ? ` - ${p.passNumber}` : ""}</p>
            </div>
            <GatePassStatusBadge status={p.status} expired={p.isExpired} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
