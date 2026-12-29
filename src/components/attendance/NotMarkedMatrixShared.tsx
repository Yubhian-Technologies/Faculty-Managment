"use client";

import { AlertCircle, Check, CheckCircle2, X } from "lucide-react";
import { hhmm12, Tag } from "@/components/dashboard/DashboardParts";
import { cn } from "@/lib/utils";
import type { NotMarkedDayCell, NotMarkedPeriodDetail } from "@/lib/studentAttendance/notMarkedReport";

export const ALL = "all";
export type DaysOption = 7 | 14 | 30;

export function istTodayISO(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

export function addDaysISO(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-21" -> "21/12" */
export function shortDM(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

export function shortDateHeading(iso: string, today: string): { top: string; sub: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  const wk = iso === today ? "Today" : d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
  return { top: shortDM(iso), sub: wk };
}

/** Only the dates on which at least one of the shown rows has a class: a day with no class for any of them (a Tuesday
 *  or Saturday with no hour of that subject, a holiday) is not a column. */
export function datesWithClasses(dates: string[], rows: { byDate: Record<string, { total: number } | undefined> }[]): string[] {
  return dates.filter((d) => rows.some((r) => (r.byDate[d]?.total ?? 0) > 0));
}

export const STATUS_BADGE: Record<NotMarkedPeriodDetail["status"], { label: string; tone: "crit" | "good" | "info" | "warn" }> = {
  NOT_MARKED: { label: "Not Marked", tone: "crit" },
  POSTED: { label: "Posted", tone: "good" },
  RUNNING: { label: "Running Now", tone: "info" },
  UPCOMING: { label: "Upcoming", tone: "warn" },
};

export function NotMarkedMatrixCell({
  rowLabel,
  dateISO,
  cell,
  isPicked,
  onSelect,
}: {
  rowLabel: string;
  dateISO: string;
  cell: NotMarkedDayCell | undefined;
  isPicked: boolean;
  onSelect: () => void;
}) {
  const baseCell = "h-10 min-w-[4.25rem] border-b border-r px-1.5 text-center tabular-nums";
  if (!cell || cell.total === 0) {
    return (
      <td className={cn(baseCell, "text-muted-foreground/40")} title={cell?.holiday ?? "No classes"}>
        –
      </td>
    );
  }
  const missedPeriods = cell.periods.filter((p) => p.status === "NOT_MARKED").map((p) => `P${p.periodNumber}`);
  const allMarked = cell.notMarked === 0 && cell.posted > 0 && cell.posted === cell.total;
  const hasMissed = cell.notMarked > 0;
  const hasPendingOnly = !hasMissed && cell.posted < cell.total;

  return (
    <td className={cn(baseCell, "p-0")}>
      <button
        type="button"
        onClick={onSelect}
        title={
          hasMissed
            ? `${rowLabel} (${shortDM(dateISO)}): ${missedPeriods.join(", ")} not marked`
            : allMarked
              ? `${rowLabel} (${shortDM(dateISO)}): All ${cell.total} periods marked`
              : `${rowLabel} (${shortDM(dateISO)}): ${cell.posted}/${cell.total} marked`
        }
        className={cn(
          "flex h-10 w-full flex-col items-center justify-center leading-none transition-colors hover:bg-muted/40",
          isPicked && "bg-primary/5 ring-2 ring-inset ring-primary",
        )}
      >
        {hasMissed ? (
          <>
            <X className="h-4 w-4 text-red-600 stroke-[2.75]" aria-label="Not Marked" />
            <span className="mt-0.5 max-w-[3.75rem] truncate text-[9px] font-semibold text-red-600">
              {missedPeriods.slice(0, 2).join(",")}
              {missedPeriods.length > 2 ? "+" : ""}
            </span>
          </>
        ) : hasPendingOnly ? (
          <>
            {cell.posted > 0 ? (
              <Check className="h-4 w-4 text-emerald-600 stroke-[2.5]" aria-label="Marked so far" />
            ) : (
              <span className="text-xs font-semibold text-blue-600">•••</span>
            )}
            <span className="mt-0.5 text-[9px] text-muted-foreground">
              {cell.posted}/{cell.total}
            </span>
          </>
        ) : (
          <Check className="h-4 w-4 text-emerald-600 stroke-[2.75]" aria-label="Marked" />
        )}
      </button>
    </td>
  );
}

export function MatrixLegend({ extra }: { extra?: React.ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        <Check className="h-3.5 w-3.5 text-emerald-600 stroke-[2.75]" /> Marked
      </span>
      <span className="inline-flex items-center gap-1">
        <X className="h-3.5 w-3.5 text-red-600 stroke-[2.75]" /> Not Marked
      </span>
      <span><b className="font-semibold text-blue-600">•••</b> Running / Upcoming</span>
      <span><b>–</b> No classes / Holiday</span>
      {extra}
    </p>
  );
}

export function NotMarkedPeriodBreakdown({
  title,
  dateISO,
  todayISO,
  cell,
  periods,
  periodFilter,
  onPeriodFilterChange,
  onClose,
  emptyLabel,
  actionSlot,
}: {
  title: string;
  dateISO: string;
  todayISO: string;
  cell: NotMarkedDayCell;
  periods: NotMarkedPeriodDetail[];
  periodFilter: "ALL" | "NOT_MARKED";
  onPeriodFilterChange: (next: "ALL" | "NOT_MARKED") => void;
  onClose?: () => void;
  emptyLabel: string;
  actionSlot?: React.ReactNode;
}) {
  const hd = shortDateHeading(dateISO, todayISO);
  return (
    <div className="rounded-xl border bg-muted/20 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {cell.notMarked > 0
            ? <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
            : <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />}
          <p className="text-sm font-semibold">
            {title} · {hd.top} ({hd.sub})
          </p>
          <span className="text-xs text-muted-foreground">
            {cell.notMarked} not marked · {cell.posted} of {cell.total} posted
          </span>
        </div>
        <div className="flex items-center gap-2">
          {actionSlot}
          <div className="inline-flex rounded-md border bg-background p-0.5 text-xs">
            {([["ALL", "All Periods"], ["NOT_MARKED", "Not Marked Only"]] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => onPeriodFilterChange(k)}
                className={cn(
                  "rounded px-2 py-0.5 font-medium",
                  periodFilter === k ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {periods.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-xs">
            <thead className="bg-muted/60 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-medium">Period</th>
                <th className="px-3 py-1.5 font-medium">Time</th>
                <th className="px-3 py-1.5 font-medium">Subject</th>
                <th className="px-3 py-1.5 font-medium">Faculty</th>
                <th className="px-3 py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {periods.map((p, idx) => {
                const badge = STATUS_BADGE[p.status];
                return (
                  <tr key={`${p.periodNumber}-${p.labBatch ?? ""}-${idx}`} className={p.status === "NOT_MARKED" ? "bg-red-50/40 dark:bg-red-950/20" : ""}>
                    <td className="px-3 py-1.5 font-semibold whitespace-nowrap">
                      P{p.periodNumber}{p.labBatch ? ` (Batch ${p.labBatch})` : ""}
                    </td>
                    <td className="px-3 py-1.5 tabular-nums whitespace-nowrap text-muted-foreground">
                      {p.startTime && p.endTime ? `${hhmm12(p.startTime)} – ${hhmm12(p.endTime)}` : "-"}
                    </td>
                    <td className="px-3 py-1.5 font-medium">{p.subjectName}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{p.facultyName || "-"}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <Tag tone={badge.tone}>{badge.label}</Tag>
                      {p.postedBy && (
                        <p className="mt-1 whitespace-normal text-muted-foreground">
                          By {p.postedBy.facultyName}{p.postedBy.subjectName ? ` (${p.postedBy.subjectName})` : ""}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
