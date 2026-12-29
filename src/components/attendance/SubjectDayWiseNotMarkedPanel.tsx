"use client";

import Link from "next/link";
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
import type { SubjectNotMarkedReportPayload, SubjectNotMarkedRow } from "@/lib/studentAttendance/notMarkedReport";

export interface SubjectDayWiseNotMarkedPanelProps {
  /** "faculty" = my own teaching subjects; "incharge" = my section's subjects; "both" = tabbed switcher (class teacher on FacultyHome). */
  mode: "faculty" | "incharge" | "both";
  sectionId?: string;
  onSectionChange?: (sectionId: string) => void;
  title?: string;
  /** On FacultyHome, hide card if there are no scheduled subjects at all. */
  hideWhenEmpty?: boolean;
}

export function SubjectDayWiseNotMarkedPanel({
  mode,
  sectionId: controlledSectionId,
  onSectionChange,
  title,
  hideWhenEmpty = false,
}: SubjectDayWiseNotMarkedPanelProps) {
  const [activeTab, setActiveTab] = useState<"incharge" | "faculty">(mode === "faculty" ? "faculty" : "incharge");
  const effectiveView: "faculty" | "incharge" = mode === "both" ? activeTab : mode;

  const [days, setDays] = useState<DaysOption>(14);
  const [localSectionId, setLocalSectionId] = useState<string>(ALL);
  const [onlyNotMarked, setOnlyNotMarked] = useState(false);
  const [periodFilter, setPeriodFilter] = useState<"ALL" | "NOT_MARKED">("ALL");
  const [selectedCell, setSelectedCell] = useState<{ rowKey: string; date: string } | null>(null);
  const [fresh, setFresh] = useState(0);

  const activeSectionId = controlledSectionId || localSectionId;
  const setActiveSectionId = (v: string) => {
    setSelectedCell(null);
    if (onSectionChange) onSectionChange(v);
    else setLocalSectionId(v);
  };

  const today = istTodayISO();
  const from = addDaysISO(today, -(days - 1));
  const to = today;

  const qs = useMemo(() => {
    const sp = new URLSearchParams({ view: effectiveView, from, to });
    if (activeSectionId && activeSectionId !== ALL) sp.set("sectionId", activeSectionId);
    if (fresh > 0) sp.set("fresh", "1");
    return sp.toString();
  }, [effectiveView, from, to, activeSectionId, fresh]);

  const query = useQuery({
    queryKey: ["not-marked-subjects", effectiveView, qs],
    queryFn: () => getJson<SubjectNotMarkedReportPayload>(`/api/college/student-attendance/not-marked?${qs}`),
    staleTime: 60_000,
  });

  const data = query.data;
  const allDates = useMemo(() => (data?.dates ? [...data.dates].sort() : []), [data]);
  const sectionOptions = data?.sections ?? [];
  const visibleRows = useMemo(() => {
    const list = data?.rows ?? [];
    return onlyNotMarked ? list.filter((r) => r.totalNotMarked > 0) : list;
  }, [data?.rows, onlyNotMarked]);
  // Days when none of the shown subjects has a class are left out of the grid and the Excel.
  const chronoDates = useMemo(() => datesWithClasses(allDates, visibleRows), [allDates, visibleRows]);

  // Only the days the listed subjects have a class: a day without their period is not a column (table and Excel).
  const classDates = useMemo(
    () => chronoDates.filter((d) => visibleRows.some((r) => (r.byDate[d]?.total ?? 0) > 0)),
    [chronoDates, visibleRows],
  );

  const totalUnmarkedCount = useMemo(
    () => (data?.rows ?? []).reduce((sum, r) => sum + r.totalNotMarked, 0),
    [data?.rows],
  );

  const detailData = useMemo(() => {
    if (!selectedCell || !data) return null;
    const row = data.rows.find((r) => r.rowKey === selectedCell.rowKey);
    const cell = row?.byDate[selectedCell.date];
    if (!row || !cell) return null;
    const periods = periodFilter === "NOT_MARKED"
      ? cell.periods.filter((p) => p.status === "NOT_MARKED")
      : cell.periods;
    return { row, date: selectedCell.date, cell, periods };
  }, [selectedCell, data, periodFilter]);

  if (hideWhenEmpty && data && data.rows.length === 0 && !onlyNotMarked && mode !== "both") {
    return null;
  }

  const heading = title ?? (effectiveView === "incharge"
    ? "Class Teacher — Section Subjects Day-Wise Attendance"
    : "My Subjects — Day-Wise Attendance Not Marked");

  const rowTitle = (r: SubjectNotMarkedRow) =>
    `${r.subjectName}${r.labBatch ? ` (Batch ${r.labBatch})` : ""}`;

  async function handleExport() {
    if (!data || visibleRows.length === 0) {
      toast({ title: "No rows to export." });
      return;
    }
    const headers = [
      "Subject",
      "Section",
      ...(effectiveView === "incharge" ? ["Faculty"] : []),
      "Total Not Marked",
      ...classDates.map((d) => {
        const h = shortDateHeading(d, data.today);
        return `${h.top} (${h.sub})`;
      }),
    ];
    const rows = visibleRows.map((r) => [
      rowTitle(r),
      r.sectionLabel,
      ...(effectiveView === "incharge" ? [r.facultyNames.join(", ") || "-"] : []),
      r.totalNotMarked,
      ...classDates.map((d) => {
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
      title: heading,
      subtitle: `${from} to ${to}`,
      headers,
      rows,
    }, `subject-attendance-not-marked-${effectiveView}-${from}-to-${to}.xlsx`);
  }

  return (
    <Panel
      id={`daywise-not-marked-${effectiveView}`}
      title={heading}
      sub={
        data
          ? `${visibleRows.length} subject${visibleRows.length === 1 ? "" : "s"} · ${totalUnmarkedCount} period${totalUnmarkedCount === 1 ? "" : "s"} not marked`
          : "Subjects on left, dates on right — click any cell to inspect periods"
      }
      loading={query.isLoading}
      error={query.isError}
      onRetry={() => void query.refetch()}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "both" && (
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist">
              {([
                { key: "incharge", label: "Section Subjects (Class Teacher)" },
                { key: "faculty", label: "My Subjects" },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === t.key}
                  onClick={() => { setActiveTab(t.key); setSelectedCell(null); setLocalSectionId(ALL); }}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    activeTab === t.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {!controlledSectionId && sectionOptions.length > 1 && (
            <Select value={activeSectionId} onValueChange={setActiveSectionId}>
              <SelectTrigger className="h-8 w-44 text-xs">
                <SelectValue placeholder="All Sections" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All Sections</SelectItem>
                {sectionOptions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label} · {s.department}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist">
            {[
              { key: false, label: "All Subjects" },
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

          <div className="ml-auto flex items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => void handleExport()} disabled={!visibleRows.length}>
              <Download className="mr-1 h-3.5 w-3.5" />Excel
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setFresh((n) => n + 1)} disabled={query.isFetching}>
              <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Left pinned: Subjects | Right scrollable: Dates (register style) */}
        {data && (visibleRows.length === 0 || classDates.length === 0 ? (
          <div className="rounded-lg border bg-muted/20 py-8 text-center text-sm text-muted-foreground">
            {onlyNotMarked
              ? "All scheduled classes in this range have attendance marked."
              : effectiveView === "incharge"
                ? "No scheduled subjects found for your in-charge section in this date range."
                : "No scheduled subjects found for you in this date range."}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="max-h-[440px] overflow-y-auto rounded-lg border bg-card">
              <div className="flex w-full max-w-full items-start">
                <table className="shrink-0 border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      <th className="sticky top-0 z-10 h-12 border-b border-r bg-muted/70 px-3 text-left font-semibold whitespace-nowrap">
                        Subject
                      </th>
                      <th className="sticky top-0 z-10 h-12 border-b border-r bg-muted/70 px-2.5 text-center font-semibold whitespace-nowrap">
                        Not Marked
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.rowKey}>
                        <td className="h-10 max-w-[14rem] truncate border-b border-r bg-card px-3 whitespace-nowrap" title={`${rowTitle(row)} · ${row.sectionLabel}${row.facultyNames.length ? ` · ${row.facultyNames.join(", ")}` : ""}`}>
                          <span className="block truncate font-semibold text-foreground leading-tight">{rowTitle(row)}</span>
                          <span className="block truncate text-[10px] text-muted-foreground leading-tight">
                            {row.sectionLabel}
                            {effectiveView === "incharge" && row.facultyNames.length > 0 ? ` · ${row.facultyNames.join(", ")}` : ""}
                          </span>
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
                        {classDates.map((d) => {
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
                        <tr key={row.rowKey}>
                          {classDates.map((d) => (
                            <NotMarkedMatrixCell
                              key={d}
                              rowLabel={`${rowTitle(row)} (${row.sectionLabel})`}
                              dateISO={d}
                              cell={row.byDate[d]}
                              isPicked={selectedCell?.rowKey === row.rowKey && selectedCell?.date === d}
                              onSelect={() => setSelectedCell(
                                selectedCell?.rowKey === row.rowKey && selectedCell?.date === d ? null : { rowKey: row.rowKey, date: d },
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

        {detailData && (
          <NotMarkedPeriodBreakdown
            title={`${rowTitle(detailData.row)} · ${detailData.row.sectionLabel}`}
            dateISO={detailData.date}
            todayISO={data!.today}
            cell={detailData.cell}
            periods={detailData.periods}
            periodFilter={periodFilter}
            onPeriodFilterChange={setPeriodFilter}
            onClose={() => setSelectedCell(null)}
            emptyLabel={`No periods match this filter for ${rowTitle(detailData.row)}.`}
            actionSlot={
              effectiveView === "faculty" && detailData.cell.notMarked > 0 ? (
                <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                  <Link href="/panel/mark-attendance">Open Mark Attendance</Link>
                </Button>
              ) : undefined
            }
          />
        )}
      </div>
    </Panel>
  );
}
