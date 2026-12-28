"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import { getJson, Panel } from "@/components/dashboard/DashboardParts";
import {
  addDaysISO, ALL, datesWithClasses, istTodayISO, MatrixLegend, NotMarkedMatrixCell, NotMarkedPeriodBreakdown, shortDateHeading,
  type DaysOption,
} from "@/components/attendance/NotMarkedMatrixShared";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import type { NotMarkedReportPayload } from "@/lib/studentAttendance/notMarkedReport";

export interface DayWiseNotMarkedPanelProps {
  scope: "hod" | "college";
  department?: string;
  year?: number;
  sectionId?: string;
  onSectionChange?: (sectionId: string) => void;
  /** Optional external date window (clipped to max 31 days ending <= today). */
  externalFrom?: string | null;
  externalTo?: string | null;
  title?: string;
}

export function DayWiseNotMarkedPanel({
  scope,
  department,
  year,
  sectionId: controlledSectionId,
  onSectionChange,
  externalFrom,
  externalTo,
  title = "Day-Wise Attendance Not Marked Report",
}: DayWiseNotMarkedPanelProps) {
  const [days, setDays] = useState<DaysOption>(14);
  const [localSectionId, setLocalSectionId] = useState<string>(ALL);
  const [onlyNotMarked, setOnlyNotMarked] = useState(false);
  const [periodFilter, setPeriodFilter] = useState<"ALL" | "NOT_MARKED">("ALL");
  const [selectedCell, setSelectedCell] = useState<{ sectionId: string; date: string } | null>(null);
  const [fresh, setFresh] = useState(0);

  const activeSectionId = controlledSectionId ?? localSectionId;
  const setActiveSectionId = (v: string) => {
    setSelectedCell(null);
    if (onSectionChange) onSectionChange(v);
    else setLocalSectionId(v);
  };

  const today = istTodayISO();
  const { from, to, clipped } = useMemo(() => {
    if (externalTo) {
      const effectiveTo = externalTo <= today ? externalTo : today;
      const minFrom = addDaysISO(effectiveTo, -30);
      if (externalFrom) {
        const effFrom = externalFrom < minFrom ? minFrom : externalFrom;
        return {
          from: effFrom <= effectiveTo ? effFrom : minFrom,
          to: effectiveTo,
          clipped: externalFrom < minFrom,
        };
      }
      return { from: addDaysISO(effectiveTo, -(days - 1)), to: effectiveTo, clipped: false };
    }
    return { from: addDaysISO(today, -(days - 1)), to: today, clipped: false };
  }, [days, externalFrom, externalTo, today]);

  const qs = useMemo(() => {
    const sp = new URLSearchParams({ from, to });
    if (department) sp.set("department", department);
    if (year) sp.set("year", String(year));
    if (activeSectionId !== ALL) sp.set("sectionId", activeSectionId);
    if (fresh > 0) sp.set("fresh", "1");
    return sp.toString();
  }, [from, to, department, year, activeSectionId, fresh]);

  const query = useQuery({
    queryKey: ["not-marked-report", scope, qs],
    queryFn: () => getJson<NotMarkedReportPayload>(`/api/college/student-attendance/not-marked?${qs}`),
    staleTime: 60_000,
  });

  const data = query.data;
  const allDates = useMemo(() => (data?.dates ? [...data.dates].sort() : []), [data]);
  const sectionOptions = useMemo(() => {
    const list = data?.sections ?? [];
    return list.filter((s) => (!department || s.department === department) && (!year || s.year === year));
  }, [data?.sections, department, year]);

  const visibleRows = useMemo(() => {
    const list = data?.rows ?? [];
    return onlyNotMarked ? list.filter((r) => r.totalNotMarked > 0) : list;
  }, [data?.rows, onlyNotMarked]);
  // Days when none of the shown rows has a class are left out of the grid and the Excel.
  const chronoDates = useMemo(() => datesWithClasses(allDates, visibleRows), [allDates, visibleRows]);

  const totalUnmarkedCount = useMemo(
    () => (data?.rows ?? []).reduce((sum, r) => sum + r.totalNotMarked, 0),
    [data?.rows],
  );

  // When a single section is selected and user hasn't picked a cell yet, preselect the most recent unposted (or active) date.
  const effectiveCell = useMemo(() => {
    if (selectedCell) return selectedCell;
    if (activeSectionId === ALL || !data) return null;
    const row = data.rows.find((r) => r.sectionId === activeSectionId);
    if (!row) return null;
    const firstMissed = data.dates.find((d) => (row.byDate[d]?.notMarked ?? 0) > 0);
    const firstWithPeriods = data.dates.find((d) => (row.byDate[d]?.total ?? 0) > 0);
    const pick = firstMissed ?? firstWithPeriods ?? data.dates[0];
    return pick ? { sectionId: row.sectionId, date: pick } : null;
  }, [selectedCell, activeSectionId, data]);

  const detailData = useMemo(() => {
    if (!effectiveCell || !data) return null;
    const row = data.rows.find((r) => r.sectionId === effectiveCell.sectionId);
    const cell = row?.byDate[effectiveCell.date];
    if (!row || !cell) return null;
    const periods = periodFilter === "NOT_MARKED"
      ? cell.periods.filter((p) => p.status === "NOT_MARKED")
      : cell.periods;
    return { row, date: effectiveCell.date, cell, periods };
  }, [effectiveCell, data, periodFilter]);

  async function handleExport() {
    if (!data || visibleRows.length === 0) {
      toast({ title: "No rows to export." });
      return;
    }
    const headers = [
      "Section",
      ...(scope === "college" ? ["Department"] : []),
      "Total Not Marked",
      ...chronoDates.map((d) => {
        const h = shortDateHeading(d, data.today);
        return `${h.top} (${h.sub})`;
      }),
    ];
    const rows = visibleRows.map((r) => [
      r.label,
      ...(scope === "college" ? [r.department] : []),
      r.totalNotMarked,
      ...chronoDates.map((d) => {
        const c = r.byDate[d];
        if (!c || c.total === 0) return c?.holiday ? "Holiday" : "-";
        if (c.notMarked > 0) {
          const ps = c.periods.filter((p) => p.status === "NOT_MARKED").map((p) => `P${p.periodNumber}`).join(",");
          return `✗ (${ps})`;
        }
        return c.posted === c.total ? "✓" : `${c.posted}/${c.total}`;
      }),
    ]);
    await downloadTableXlsx({
      title,
      subtitle: `${from} to ${to}`,
      headers,
      rows,
    }, `attendance-not-marked-${from}-to-${to}.xlsx`);
  }

  return (
    <Panel
      id="daywise-not-marked"
      title={title}
      sub={
        data
          ? `${visibleRows.length} section${visibleRows.length === 1 ? "" : "s"} · ${totalUnmarkedCount} period${totalUnmarkedCount === 1 ? "" : "s"} not marked${clipped ? " · showing latest 31 days" : ""}`
          : "Sections on left, dates on right — click any cell to view all periods"
      }
      loading={query.isLoading}
      error={query.isError}
      onRetry={() => void query.refetch()}
    >
      <div className="space-y-3">
        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={activeSectionId} onValueChange={setActiveSectionId}>
            <SelectTrigger className="h-8 w-44 text-xs">
              <SelectValue placeholder="All Sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Sections</SelectItem>
              {sectionOptions.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}{scope === "college" ? ` · ${s.department}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist">
            {[
              { key: false, label: "All Sections" },
              { key: true, label: "Only Not Marked" },
            ].map((tab) => (
              <button
                key={String(tab.key)}
                type="button"
                role="tab"
                aria-selected={onlyNotMarked === tab.key}
                onClick={() => setOnlyNotMarked(tab.key)}
                className={cn(
                  "rounded-md px-2.5 py-1 font-medium transition-colors",
                  onlyNotMarked === tab.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!externalFrom && (
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
              {([7, 14, 30] as DaysOption[]).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setDays(n)}
                  className={cn(
                    "rounded-md px-2 py-1 font-medium transition-colors",
                    days === n ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {n}d
                </button>
              ))}
            </div>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => void handleExport()} disabled={!visibleRows.length}>
              <Download className="mr-1 h-3.5 w-3.5" />Excel
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setFresh((n) => n + 1)} disabled={query.isFetching}>
              <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Left pinned: Sections | Right scrollable: Dates (register style) */}
        {data && (visibleRows.length === 0 || chronoDates.length === 0 ? (
          <div className="rounded-lg border bg-muted/20 py-8 text-center text-sm text-muted-foreground">
            {onlyNotMarked
              ? "All scheduled classes in this range have attendance marked."
              : "No sections or scheduled teaching days found in this date range."}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="max-h-[440px] overflow-y-auto rounded-lg border bg-card">
              <div className="flex w-full max-w-full items-start">
                <table className="shrink-0 border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      <th className="sticky top-0 z-10 h-12 border-b border-r bg-muted/70 px-3 text-left font-semibold whitespace-nowrap">
                        Section
                      </th>
                      <th className="sticky top-0 z-10 h-12 border-b border-r bg-muted/70 px-2.5 text-center font-semibold whitespace-nowrap">
                        Not Marked
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.sectionId}>
                        <td className="h-10 border-b border-r bg-card px-3 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setActiveSectionId(activeSectionId === row.sectionId ? ALL : row.sectionId)}
                            className="text-left hover:text-primary hover:underline"
                            title="Filter to this section"
                          >
                            <span>{row.label}</span>
                            {scope === "college" && (
                              <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">({row.department})</span>
                            )}
                          </button>
                        </td>
                        <td className="h-10 border-b border-r bg-card px-2.5 text-center tabular-nums">
                          {row.totalNotMarked > 0 ? (
                            <span className="font-bold text-red-600">{row.totalNotMarked}</span>
                          ) : (
                            <span className="font-semibold text-emerald-600">0</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="min-w-0 flex-1 overflow-x-auto">
                  <table className="border-separate border-spacing-0 text-xs">
                    <thead>
                      <tr>
                        {chronoDates.map((d) => {
                          const h = shortDateHeading(d, data.today);
                          return (
                            <th key={d} className="sticky top-0 z-10 h-12 min-w-[4.25rem] border-b border-r bg-muted/70 px-1.5 text-center font-medium leading-tight whitespace-nowrap">
                              <span className="block font-semibold text-foreground">{h.top}</span>
                              <span className="block text-[10px] text-muted-foreground">{h.sub}</span>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row) => (
                        <tr key={row.sectionId}>
                          {chronoDates.map((d) => (
                            <NotMarkedMatrixCell
                              key={d}
                              rowLabel={row.label}
                              dateISO={d}
                              cell={row.byDate[d]}
                              isPicked={effectiveCell?.sectionId === row.sectionId && effectiveCell?.date === d}
                              onSelect={() => setSelectedCell(
                                effectiveCell?.sectionId === row.sectionId && effectiveCell?.date === d
                                  ? null
                                  : { sectionId: row.sectionId, date: d },
                              )}
                            />
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <MatrixLegend extra={<span>· Click any cell to see period details</span>} />
          </div>
        ))}

        {/* Selected (Section, Date) -> All Periods breakdown */}
        {detailData && (
          <NotMarkedPeriodBreakdown
            title={detailData.row.label}
            dateISO={detailData.date}
            todayISO={data!.today}
            cell={detailData.cell}
            periods={detailData.periods}
            periodFilter={periodFilter}
            onPeriodFilterChange={setPeriodFilter}
            onClose={selectedCell ? () => setSelectedCell(null) : undefined}
            emptyLabel={`No periods match this filter for ${detailData.row.label}.`}
          />
        )}
      </div>
    </Panel>
  );
}
