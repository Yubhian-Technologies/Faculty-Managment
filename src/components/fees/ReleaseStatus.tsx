"use client";

import { cn } from "@/lib/utils";
import { RELEASE_LABEL, type ReleaseState, type ReleaseStatus } from "@/lib/fees/rules";

// FR fee reimbursement status (lib/fees/rules.ts releaseState) - the same badge on every login: Student > Fees,
// Collect, Dues, the Scholarship Cell list. The government's part is never shown as "paid" until it is released.

const TONE: Record<ReleaseStatus, string> = {
  NOT_RELEASED: "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300",
  PARTIALLY_RELEASED: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  FULLY_RELEASED: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
};

const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export function ReleaseBadge({ status, className }: { status: ReleaseStatus; className?: string }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold", TONE[status], className)}>{RELEASE_LABEL[status]}</span>;
}

/** "₹40,000 of ₹1,01,000 released · ₹61,000 pending" (+ excess when more than the share arrived). */
export function releaseLine(r: ReleaseState): string {
  if (r.status === "NOT_RELEASED") return `${rupee(r.share)} pending from the government`;
  if (r.status === "FULLY_RELEASED") return `${rupee(r.released)} released${r.excess ? ` (${rupee(r.excess)} more than the share)` : ""}`;
  return `${rupee(r.released)} of ${rupee(r.share)} released · ${rupee(r.pending)} pending`;
}

export function ReleaseSummary({ release, className }: { release: ReleaseState; className?: string }) {
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      <ReleaseBadge status={release.status} />
      <span className="text-xs text-muted-foreground">{releaseLine(release)}</span>
    </span>
  );
}
