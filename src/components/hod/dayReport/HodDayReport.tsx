"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useAuthStore } from "@/store/authStore";
import { downloadDayReportPdf } from "./dayReportPdf";
import { ChevronLeft, ChevronRight, FileDown, Download } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getJson } from "@/components/dashboard/DashboardParts";
import { downloadTableXlsx, type TableExport } from "@/lib/attendance/tableExport";
import { cn, dmy } from "@/lib/utils";
import { DayTab, rosterOfDepartment, type DayData, type RosterRow } from "./DayTab";
import { HistoryTab } from "./HistoryTab";

// Day Report: any previous day (Day) and a range of days (History) - the HOD's department, or (collegeWide: Principal /
// VP / College Admin) the whole college with a Department picker that narrows every panel, the PDF and Excel. The
// date, tab and department sit in the URL (?date=&tab=&department=) so a day can be shared or reopened. Defaults to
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
  const pickedDept = collegeWide ? (params.get("department") ?? "") : "";
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const { collegeInfo } = useCollegeInfo();
  const ownDepartment = useAuthStore((st) => st.user?.department ?? "");
  const department = collegeWide ? (pickedDept || "Whole College") : ownDepartment;

  const go = (next: { date?: string; tab?: string; department?: string }) => {
    const sp = new URLSearchParams(params.toString());
    if (next.date) sp.set("date", next.date);
    if (next.tab) sp.set("tab", next.tab);
    if (next.department !== undefined) { if (next.department) sp.set("department", next.department); else sp.delete("department"); }
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  };
  // Once, on open: put the default date in the URL so the day can be shared / reopened.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!params.get("date")) go({ date }); }, []);

  const q = useQuery({
    queryKey: ["dayreport", "day", api, pickedDept, date],
    enabled: tab === "day",
    staleTime: date === today ? 60_000 : 10 * 60_000,
    queryFn: () => getJson<DayData>(`${api}?date=${date}${pickedDept ? `&department=${encodeURIComponent(pickedDept)}` : ""}`),
  });
  // The Department picker's choices: every department with sections (the day keeps the full list even when narrowed).
  const deptOptions = [...(q.data?.departments ?? [])].sort();

  function exportDay(kind: "xlsx" | "pdf") {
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
      rows.push([s.label, `P${p}`, c.subject, c.faculty, c.status === "POSTED" ? "Posted" : "Not posted", c.status === "POSTED" ? `${c.present ?? 0}/${c.total ?? 0}` : "-",
        (c.absent ?? []).map((a) => a.rollNumber).join(", "), flagText(c.flags), c.classWork ?? ""]);
    }
    const table: TableExport = {
      title: "Day Report - Classes and Attendance", subtitle: `${collegeWide ? `${department} · ` : ""}${longDay(d.date)}, ${dmy(d.date)}`,
      headers: ["Section", "Period", "Subject", "Faculty", "Status", "Present", "Absent (Regd. No)", "Notes", "Class Work"], rows,
    };
    setBusy(true);
    const done = () => setBusy(false);
    if (kind === "xlsx") { void downloadTableXlsx(table, `Day_Report_${d.date}.xlsx`).finally(done); return; }
    const cached = queryClient.getQueryData<RosterRow[]>(["dayreport", "roster", d.date]);
    const roster = cached ? rosterOfDepartment(cached, pickedDept) : undefined;
    void downloadDayReportPdf(d, roster, collegeInfo ?? undefined, department).finally(done);
  }

  return (
    <div className="max-w-7xl space-y-5">
      <PageHeader title="Day Report" description={collegeWide
        ? "Everything that happened in the college on a day, or over a range of days - the whole college or one department."
        : "Everything that happened in your department on a day, or over a range of days."} />
      {collegeWide && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Department</span>
          <select aria-label="Department" value={pickedDept} onChange={(e) => go({ department: e.target.value })}
            className="h-9 min-w-[220px] rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
            <option value="">Whole College</option>
            {(deptOptions.length ? deptOptions : pickedDept ? [pickedDept] : []).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          {!pickedDept && <span className="text-xs text-muted-foreground">The whole college takes longer the first time a day is opened.</span>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-sm" role="tablist" aria-label="Day or history">
          {([["day", "Day"], ["history", "History"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => go({ tab: k })}
              className={cn("rounded-md px-4 py-1.5 font-medium", tab === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
        </div>
        {tab === "day" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => go({ date: addDays(date, -1) })}><ChevronLeft className="h-4 w-4" /></Button>
            <div className="flex items-center gap-2">
              <span className="hidden text-sm font-medium sm:inline">{longDay(date)}</span>
              <Input type="date" className="w-40" value={date} max={today} onChange={(e) => e.target.value && go({ date: e.target.value })} />
            </div>
            <Button variant="outline" size="icon" aria-label="Next day" disabled={date >= today} onClick={() => go({ date: addDays(date, 1) })}><ChevronRight className="h-4 w-4" /></Button>
            <Button variant="outline" size="sm" disabled={date === today} onClick={() => go({ date: today })}>Today</Button>
            <Button variant="outline" size="sm" disabled={!q.data || busy} onClick={() => exportDay("pdf")}><FileDown className="mr-1.5 h-3.5 w-3.5" />Print / PDF</Button>
            <Button variant="outline" size="sm" disabled={!q.data || busy} onClick={() => exportDay("xlsx")}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
          </div>
        )}
      </div>
      {tab === "day"
        ? <DayTab data={q.data} loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()} department={pickedDept} />
        : <HistoryTab today={today} api={api} department={pickedDept} onOpenDay={(d) => go({ date: d, tab: "day" })} />}
    </div>
  );
}
