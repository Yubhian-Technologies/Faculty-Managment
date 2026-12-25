"use client";

import { cellFacultyLabel } from "@/lib/dashboard/hodDashboard";
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useAuthStore } from "@/store/authStore";
import { downloadDayReportPdf } from "./dayReportPdf";
import { ChevronLeft, ChevronRight, Download, FileDown, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { LoadButton } from "@/components/shared/LoadButton";
import { Input } from "@/components/ui/input";
import { getJson } from "@/components/dashboard/DashboardParts";
import { downloadTableDocx, downloadTableXlsx, type TableExport } from "@/lib/attendance/tableExport";
import { cn, dmy } from "@/lib/utils";
import { DayTab, rosterOfDepartment, type DayData, type RosterRow } from "./DayTab";
import { HistoryTab } from "./HistoryTab";

// Day Report: any previous day (Day) and a range of days (History) - the HOD's department, or (collegeWide: Principal /
// VP / College Admin) the whole college with a Department picker that narrows every panel, the PDF and Excel. The
// date, tab and filter sit in the URL (?date=&tab=&course=&year=&branch=) so a day can be shared or reopened. Defaults to
// the last weekday before today.

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const lastClassDay = (today: string) => { let d = addDays(today, -1); if (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) d = addDays(d, -1); return d; };
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });

export function HodDayReport({ collegeWide = false }: { collegeWide?: boolean }) {
  const api = collegeWide ? "/api/college/principal/day-report" : "/api/college/hod/day-report";
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const today = istToday();
  const asked = params.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today ? asked : lastClassDay(today);
  const tab = params.get("tab") === "history" ? "history" : "day";
  // Whole-college report: the dashboard's Course / Year / Branch filter (the older ?department= reads as the branch).
  const pickedCourse = collegeWide ? (params.get("course") ?? "") : "";
  const pickedYear = /^[1-6]$/.test(params.get("year") ?? "") ? (params.get("year") as string) : "";
  const pickedDept = collegeWide ? (params.get("branch") ?? params.get("department") ?? "") : "";
  const filterQs = [pickedCourse && `course=${encodeURIComponent(pickedCourse)}`, pickedYear && `year=${pickedYear}`, pickedDept && `branch=${encodeURIComponent(pickedDept)}`].filter(Boolean).join("&");
  const choices = useQuery({
    queryKey: ["dayreport", "filters"], enabled: collegeWide, staleTime: 10 * 60_000,
    queryFn: () => getJson<{ combos: { course: string; year: number; branch: string }[]; codes: Record<string, string> }>("/api/college/principal/dashboard?part=filters"),
  });
  const ownYears = useQuery({
    queryKey: ["dayreport", "years"], enabled: !collegeWide, staleTime: 10 * 60_000,
    queryFn: () => getJson<{ years: number[] }>(`${api}?years=1`),
  });
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const { collegeInfo } = useCollegeInfo();
  const ownDepartment = useAuthStore((st) => st.user?.department ?? "");
  const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
  const department = collegeWide
    ? ([pickedCourse, pickedYear && `${ROMAN[Number(pickedYear)]} Year`, pickedDept].filter(Boolean).join(" · ") || "Whole College")
    : [ownDepartment, pickedYear && `${ROMAN[Number(pickedYear)]} Year`].filter(Boolean).join(" · ");

  const go = (next: { date?: string; tab?: string; course?: string; year?: string; branch?: string }) => {
    const sp = new URLSearchParams(params.toString());
    if (next.date) sp.set("date", next.date);
    if (next.tab) sp.set("tab", next.tab);
    for (const k of ["course", "year", "branch"] as const) {
      const v = next[k];
      if (v !== undefined) { if (v) sp.set(k, v); else sp.delete(k); }
    }
    if (next.branch !== undefined) sp.delete("department");
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  };
  // Once, on open: put the default date in the URL so the day can be shared / reopened.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!params.get("date")) go({ date }); }, []);

  const q = useQuery({
    queryKey: ["dayreport", "day", api, filterQs, date],
    enabled: tab === "day",
    staleTime: date === today ? 60_000 : 10 * 60_000,
    queryFn: () => getJson<DayData>(`${api}?date=${date}${filterQs ? `&${filterQs}` : ""}`),
  });
  // The filter's choices: only combinations that have sections (a year once the course is picked, a branch once both).
  const combos = choices.data?.combos ?? [];
  const up = (x: string) => x.trim().toUpperCase().replace(/\s+/g, " ");
  const courseOptions = [...new Map(combos.map((c) => [up(c.course), c.course])).values()].sort();
  const yearOptions = [...new Set(combos.filter((c) => !pickedCourse || up(c.course) === up(pickedCourse)).map((c) => c.year))].sort((a, b) => a - b);
  const branchOptions = [...new Set(combos.filter((c) => (!pickedCourse || up(c.course) === up(pickedCourse)) && (!pickedYear || c.year === Number(pickedYear))).map((c) => c.branch))]
    .sort((a, b) => (choices.data?.codes[a] ?? a).localeCompare(choices.data?.codes[b] ?? b));
  const selectCls = "h-10 w-full rounded-lg border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 sm:w-auto sm:min-w-[170px]";

  function exportDay(kind: "xlsx" | "docx" | "pdf") {
    const d = q.data;
    if (!d) return;
    const flagText = (f: NonNullable<DayData["classes"]["cells"][string]["flags"]> | undefined) => [
      f?.late && `Late: ${f.late.reason}`, f?.offline && "Offline", f?.adjustedFrom && `Adjusted from ${f.adjustedFrom}`,
      f?.substituteFor && `Substitute for ${f.substituteFor}`, f?.edited && `Edited by ${f.edited.byName}`,
    ].filter(Boolean).join("; ");
    const rows: TableExport["rows"] = [];
    for (const s of d.classes.sections) for (const p of d.classes.periods) {
      const c = d.classes.cells[`${s.id}|${p}`];
      if (!c || (c.status !== "POSTED" && c.status !== "OVERDUE")) continue;
      rows.push([s.label, `P${p}`, c.subject, cellFacultyLabel(c), c.status === "POSTED" ? "Posted" : "Not posted", c.status === "POSTED" ? `${c.present ?? 0}/${c.total ?? 0}` : "-",
        (c.absent ?? []).map((a) => a.rollNumber).join(", "), flagText(c.flags), c.classWork ?? ""]);
    }
    const table: TableExport = {
      title: "Day Report - Classes and Attendance", subtitle: `${collegeWide ? `${department} · ` : ""}${longDay(d.date)}, ${dmy(d.date)}`,
      headers: ["Section", "Period", "Subject", "Faculty", "Status", "Present", "Absent (Regd. No)", "Notes", "Class Work"], rows,
    };
    setBusy(true);
    const done = () => setBusy(false);
    if (kind === "xlsx") { void downloadTableXlsx(table, `Day_Report_${d.date}.xlsx`).finally(done); return; }
    if (kind === "docx") {
      void downloadTableDocx({
        ...table,
        college: collegeInfo ? { name: collegeInfo.name, address: collegeInfo.address, phone: collegeInfo.phone, logoUrl: collegeInfo.logoUrl } : undefined,
      }, `Day_Report_${d.date}.docx`, { leftCols: [0, 2, 3, 6, 7, 8], landscape: true }).finally(done);
      return;
    }
    const cached = queryClient.getQueryData<RosterRow[]>(["dayreport", "roster", d.date]);
    const roster = cached ? rosterOfDepartment(cached, pickedDept) : undefined;
    void downloadDayReportPdf(d, roster, collegeInfo ?? undefined, department).finally(done);
  }

  return (
    <div className="max-w-7xl space-y-5">
      <PageHeader title="Day Report" description={collegeWide
        ? "Daily/periodic college activity log, filterable by course, year, and branch."
        : "Daily/periodic department activity log."} />
      {collegeWide && (
        <section aria-label="Filter" className="sticky top-16 z-10 rounded-2xl border bg-card/95 px-4 py-3 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-card/85">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Course
              <select className={selectCls} value={pickedCourse} onChange={(e) => go({ course: e.target.value, year: "", branch: "" })}>
                <option value="">All Courses</option>
                {courseOptions.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Year
              <select className={selectCls} value={pickedYear} onChange={(e) => go({ year: e.target.value, branch: "" })}>
                <option value="">All Years</option>
                {yearOptions.map((y) => <option key={y} value={String(y)}>{ROMAN[y] ?? y} Year</option>)}
              </select>
            </label>
            <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Branch
              <select className={selectCls} value={pickedDept} onChange={(e) => go({ branch: e.target.value })}>
                <option value="">All Branches</option>
                {(branchOptions.length ? branchOptions : pickedDept ? [pickedDept] : []).map((b) => <option key={b} value={b}>{choices.data?.codes[b] ? `${choices.data.codes[b]} - ${b}` : b}</option>)}
              </select>
            </label>
            <div className="flex min-h-10 flex-1 flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">Showing: <b className="font-semibold text-foreground">{department}</b></span>
              {filterQs && <Button variant="outline" size="sm" onClick={() => go({ course: "", year: "", branch: "" })}>Clear</Button>}
            </div>
          </div>
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-sm" role="tablist" aria-label="Day or period">
          {([["day", "Day"], ["history", "Period"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => go({ tab: k })}
              className={cn("rounded-md px-4 py-1.5 font-medium", tab === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
        </div>
        {!collegeWide && (ownYears.data?.years.length ?? 0) > 1 && (
          <select aria-label="Year" className={selectCls} value={pickedYear} onChange={(e) => go({ year: e.target.value })}>
            <option value="">All Years</option>
            {ownYears.data!.years.map((y) => <option key={y} value={String(y)}>{ROMAN[y] ?? y} Year</option>)}
          </select>
        )}
        {tab === "day" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => go({ date: addDays(date, -1) })}><ChevronLeft className="h-4 w-4" /></Button>
            <div className="flex items-center gap-2">
              <span className="hidden text-sm font-medium sm:inline">{longDay(date)}</span>
              <Input type="date" className="w-40" value={date} max={today} onChange={(e) => e.target.value && go({ date: e.target.value })} />
            </div>
            <Button variant="outline" size="icon" aria-label="Next day" disabled={date >= today} onClick={() => go({ date: addDays(date, 1) })}><ChevronRight className="h-4 w-4" /></Button>
            <Button variant="outline" size="sm" disabled={date === today} onClick={() => go({ date: today })}>Today</Button>
            <LoadButton dirty={false} loading={q.isFetching} onClick={() => void q.refetch()} className="h-9 px-3 text-xs" />
            <Button variant="outline" size="sm" disabled={!q.data || busy} onClick={() => exportDay("pdf")}><FileDown className="mr-1.5 h-3.5 w-3.5" />Print / PDF</Button>
            <Button variant="outline" size="sm" disabled={!q.data || busy} onClick={() => exportDay("docx")}><FileText className="mr-1.5 h-3.5 w-3.5" />Document</Button>
            <Button variant="outline" size="sm" disabled={!q.data || busy} onClick={() => exportDay("xlsx")}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
          </div>
        )}
      </div>
      {tab === "day"
        ? <DayTab data={q.data} loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()} department={pickedDept} />
        : <HistoryTab today={today} api={api} filterQs={filterQs} onOpenDay={(d) => go({ date: d, tab: "day" })} />}
    </div>
  );
}
