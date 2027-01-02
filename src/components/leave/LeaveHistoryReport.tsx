"use client";

import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useState, Fragment } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { History, Search, FileSpreadsheet, FileDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/EmptyState";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toCSV, downloadCSV } from "@/lib/utils/csv";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { toast } from "@/hooks/useToast";
import { EFFECTIVE_CATEGORY_LABELS, EFFECTIVE_CATEGORY_ORDER } from "@/types/leave";
import type { EffectiveLeaveCategory, LeaveTypeCode } from "@/types/leave";
import { ROLE_LABELS } from "@/types";
import type { Department, UserRole } from "@/types";
import { formatDate } from "@/lib/utils";
import { recordYearOptions } from "@/lib/utils/yearOptions";

function roleTag(role: string): string | null {
  if (role === "HOD") return "HOD";
  if (role === "PANEL_MEMBER") return null;
  return ROLE_LABELS[role as UserRole] ?? role;
}

// A refused / failed request must reach the screen as its own reason - reading `rows` off an error body made it look
// exactly like a department with no faculty.
async function readReport<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? "Unable to load the leave register. Try again; if it continues, contact the administrator.");
  return body;
}

const CATEGORY_TABS = EFFECTIVE_CATEGORY_ORDER.map((key) => ({ key, label: EFFECTIVE_CATEGORY_LABELS[key] }));

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const YEARS = recordYearOptions();

// OD is unlimited (no balance) - only "taken" is meaningful for it.
const BALANCE_TYPES: LeaveTypeCode[] = ["CL", "SL", "SCL", "EL"];

interface TypeSummary {
  taken: number;
  opb?: number;
  clb?: number;
}

interface PeriodSummary {
  types: Partial<Record<LeaveTypeCode, TypeSummary>>;
  lopDays: number;
  otherDays: number;
}

export interface LeaveHistoryReportRow extends PeriodSummary {
  uid: string;
  employeeId: string;
  name: string;
  role: string;
  category: EffectiveLeaveCategory | null;
  dateOfJoining?: string | null;
}

interface YearlyMonthSummary extends PeriodSummary {
  month: number; // 1-12
}

interface LeaveYearlyReportRow {
  uid: string;
  employeeId: string;
  name: string;
  role: string;
  category: EffectiveLeaveCategory | null;
  dateOfJoining?: string | null;
  months: YearlyMonthSummary[];
  totals: PeriodSummary;
}

// Flat, single-header-row CSV export shape - the register format College
// Office already maintains outside the app, so a filled sheet from here
// round-trips back through the Leave History import as-is. VC OPB/CLB are
// always 0 - VC (On Duty) is unlimited, no balance is ever tracked for it,
// same as OD everywhere else in this module.
const EXPORT_HEADERS = [
  "Sno", "Employee Code", "Employee Name", "Department", "Date of Joining", "Payroll Month",
  "Leaves Taken", "Days Attended", "Weekly Offs", "Holidays", "LOP",
  "CL OPB", "SL OPB", "EL OPB", "VC OPB",
  "CL", "SL", "EL", "VC",
  "CL CLB", "SL CLB", "EL CLB", "VC CLB",
  "Category", "Location",
];

function formatPayrollMonth(year: number, month: number): string {
  return `${year}/${String(month).padStart(2, "0")}/01`;
}

function formatJoinDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : formatDate(d);
}

// "Weekly Offs" isn't stored anywhere - it's just how many Sundays fall in
// the month, read straight off the calendar rather than tracked per employee.
function countSundaysInMonth(year: number, month: number): number {
  const daysInMonth = new Date(year, month, 0).getDate();
  let count = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    if (new Date(year, month - 1, day).getDay() === 0) count++;
  }
  return count;
}

function totalSundaysInYear(year: number): number {
  let count = 0;
  for (let month = 1; month <= 12; month++) count += countSundaysInMonth(year, month);
  return count;
}

function exportRow(params: {
  sno: number;
  employeeId: string;
  name: string;
  department: string;
  dateOfJoining: string | null | undefined;
  payrollMonth: string;
  period: PeriodSummary;
  category: EffectiveLeaveCategory | null;
  location: string;
  weeklyOffs: number;
  holidays: number;
}): string[] {
  const { sno, employeeId, name, department, dateOfJoining, payrollMonth, period, category, location, weeklyOffs, holidays } = params;
  const t = period.types;
  // Each type's `taken` (computeMonthSummary in monthlySummary.ts) is the
  // request's full totalDays, LOP overflow included - lopDays must NOT be
  // added again here, or any month with LOP double-counts those same days.
  const leavesTaken =
    (t.CL?.taken ?? 0) + (t.SL?.taken ?? 0) + (t.EL?.taken ?? 0) + (t.OD?.taken ?? 0) + period.otherDays;
  return [
    String(sno), employeeId, name, department, formatJoinDate(dateOfJoining), payrollMonth,
    String(leavesTaken), "", String(weeklyOffs), String(holidays), String(period.lopDays || 0),
    String(t.CL?.opb ?? ""), String(t.SL?.opb ?? ""), String(t.EL?.opb ?? ""), "0",
    String(t.CL?.taken ?? 0), String(t.SL?.taken ?? 0), String(t.EL?.taken ?? 0), String(t.OD?.taken ?? 0),
    String(t.CL?.clb ?? ""), String(t.SL?.clb ?? ""), String(t.EL?.clb ?? ""), "0",
    category ? EFFECTIVE_CATEGORY_LABELS[category] : "", location,
  ];
}

interface LeaveHistoryReportProps {
  // Full API URL (minus year/month, which this component appends and manages
  // itself) - e.g. "/api/college/leave-history-report?departmentId=abc" or
  // "/api/college/leave-history-report" (HOD - self-resolves department).
  // The yearly view hits the same path with "/yearly" inserted before the
  // query string (see toYearlyApiUrl below) - that route mirrors this one.
  apiUrl: string;
  queryKey: unknown[];
  // Base path an employee row links to - e.g. "/hod/leave-history" or
  // "/principal/leave-history/{deptId}".
  employeeHrefBase: string;
  emptyTitle?: string;
  // New Joining/Vacation/Non-Vacation only helps when a roster mixes staff
  // types (a department's teaching + technical staff). A single college-wide
  // role's own register (Academics, College Office, ...) is already filtered to
  // just that role, so the split only hides the one or two people in it
  // behind an extra click - default true, the role-based registers pass false.
  showCategoryFilter?: boolean;
}

function toYearlyApiUrl(apiUrl: string): string {
  const [base, query] = apiUrl.split("?");
  return query ? `${base}/yearly?${query}` : `${base}/yearly`;
}

const th = "border border-blue-900 bg-[#0a0a7a] text-white px-3 py-2 text-xs font-semibold text-center whitespace-nowrap";
const td = "border px-3 py-2 text-sm text-center whitespace-nowrap";

// The Attendance/CL/SL/SCL/EL/OD/Others cells - identical structure for a
// month row in either view, so both the monthly table and each month/total
// row of the yearly table render through this. `weeklyOffs` is the Sundays
// count for the month(s) this row covers - see countSundaysInMonth/
// totalSundaysInYear, computed straight off the calendar, not stored data.
// `holidays` is the count of Office-maintained Academic Calendar Holidays
// (see api/college/holidays) falling in the same month(s) - real data, not
// calendar math like weeklyOffs.
function PeriodCells({ period, weeklyOffs, holidays }: { period: PeriodSummary; weeklyOffs: number; holidays: number }) {
  return (
    <>
      <td className={td}>-</td>
      <td className={td}>{weeklyOffs || "-"}</td>
      <td className={td}>{holidays || "-"}</td>
      <td className={td}>{period.lopDays || "-"}</td>
      {BALANCE_TYPES.map((code) => {
        const t = period.types[code];
        return (
          <Fragment key={code}>
            <td className={td}>{t ? t.taken : "-"}</td>
            <td className={td}>{t?.opb ?? "-"}</td>
            <td className={td}>{t?.clb ?? "-"}</td>
          </Fragment>
        );
      })}
      <td className={td}>{period.types.OD ? period.types.OD.taken : "-"}</td>
      <td className={td}>{period.otherDays || "-"}</td>
    </>
  );
}

function ReportTableHead({ monthColumn }: { monthColumn: boolean }) {
  return (
    <thead>
      <tr>
        <th rowSpan={2} className={th}>Sno</th>
        <th rowSpan={2} className={th}>Employee Code</th>
        <th rowSpan={2} className={th}>Employee Name</th>
        <th rowSpan={2} className={th}>Category</th>
        {monthColumn && <th rowSpan={2} className={th}>Month</th>}
        <th colSpan={4} className={th}>Attendance</th>
        {BALANCE_TYPES.map((code) => (
          <th key={code} colSpan={3} className={th}>{code}</th>
        ))}
        <th className={th}>OD</th>
        <th className={th}>Others</th>
      </tr>
      <tr>
        <th className={th}>Days Attended</th>
        <th className={th}>Weekly Offs</th>
        <th className={th}>Holidays</th>
        <th className={th}>LOP</th>
        {BALANCE_TYPES.map((code) => (
          <Fragment key={code}>
            <th className={th}>Taken</th>
            <th className={th}>OPB</th>
            <th className={th}>CLB</th>
          </Fragment>
        ))}
        <th className={th}>Taken</th>
        <th className={th}>Taken</th>
      </tr>
    </thead>
  );
}

const MODE_TABS = [
  { key: "month", label: "Monthly" },
  { key: "year", label: "Full Year" },
];

// Monthly leave register table: month/year picker + the two-tier-header
// register itself. Shared by Principal (per department, HOD row included)
// and HOD (own department only, HOD row excluded - see the API route).
export function LeaveHistoryReport({ apiUrl, queryKey, employeeHrefBase, emptyTitle, showCategoryFilter = true }: LeaveHistoryReportProps) {
  // Settings > Website Display Name > "Attendance and leave": names shown (and exported) as Display Names - display only.
  const { nameFor } = useFacultyDisplayNames();
  const now = new Date();
  const [mode, setMode] = useState<"month" | "year">("month");
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [category, setCategory] = useState<EffectiveLeaveCategory>("vacation");
  const [search, setSearch] = useState("");
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  // What Load last asked for. The register used to fetch the moment the page
  // opened and again on every picker change - a whole department's year of
  // balances pulled before anyone had said which month they wanted. Nothing
  // is fetched until this is set.
  const [applied, setApplied] = useState<{ mode: "month" | "year"; year: number; month: number } | null>(null);

  // Everything that reads the DATA - the queries, the exports, the table's own
  // month arithmetic - goes through these, never the live pickers above. A
  // picker moved but not yet loaded must not relabel the rows already on
  // screen as belonging to a month they were never fetched for.
  const shownMode = applied?.mode ?? mode;
  const shownYear = applied?.year ?? year;
  const shownMonth = applied?.month ?? month;
  const filtersMoved = !!applied && (applied.mode !== mode || applied.year !== year || (mode === "month" && applied.month !== month));

  const monthlyQuery = useQuery({
    queryKey: [...queryKey, "month", shownYear, shownMonth],
    queryFn: () =>
      fetch(`${apiUrl}${apiUrl.includes("?") ? "&" : "?"}year=${shownYear}&month=${shownMonth}`)
        .then((r) => readReport<{ department: Department; rows: LeaveHistoryReportRow[]; location?: string; holidaysCount?: number; holidaysByMonth?: number[]; importedYearly?: undefined }>(r)),
    enabled: applied?.mode === "month",
  });

  const yearlyApiUrl = toYearlyApiUrl(apiUrl);
  const yearlyQuery = useQuery({
    queryKey: [...queryKey, "year", shownYear],
    queryFn: () =>
      fetch(`${yearlyApiUrl}${yearlyApiUrl.includes("?") ? "&" : "?"}year=${shownYear}`)
        .then((r) => readReport<{ department: Department; rows: LeaveYearlyReportRow[]; location?: string; holidaysCount?: number; holidaysByMonth?: number[]; importedYearly?: Record<string, { weeklyOffs?: number; holidays?: number }> }>(r)),
    enabled: applied?.mode === "year",
  });

  const { data, isLoading, error: loadError } = shownMode === "month" ? monthlyQuery : yearlyQuery;
  const categoryRows = showCategoryFilter
    ? (data?.rows ?? []).filter((row) => row.category === category)
    : (data?.rows ?? []);
  const searchTerm = search.trim().toLowerCase();
  const rows = searchTerm
    ? categoryRows.filter(
        (row) =>
          row.employeeId.toLowerCase().includes(searchTerm) ||
          row.name.toLowerCase().includes(searchTerm)
      )
    : categoryRows;

  function buildExportRows(): string[][] {
    const department = data?.department?.name ?? "";
    const location = data?.location ?? "";
    const holidaysByMonth = data?.holidaysByMonth ?? [];
    return shownMode === "month"
      ? (rows as LeaveHistoryReportRow[]).map((row, i) =>
          exportRow({
            sno: i + 1,
            employeeId: row.employeeId,
            name: nameFor("attendanceLeave", { uid: row.uid }, row.name),
            department,
            dateOfJoining: row.dateOfJoining,
            payrollMonth: formatPayrollMonth(shownYear, shownMonth),
            period: row,
            category: row.category,
            location,
            weeklyOffs: countSundaysInMonth(shownYear, shownMonth),
            holidays: data?.holidaysCount ?? 0,
          })
        )
      : (rows as LeaveYearlyReportRow[]).flatMap((row, i) => [
          ...row.months.map((m) =>
            exportRow({
              sno: i + 1,
              employeeId: row.employeeId,
              name: nameFor("attendanceLeave", { uid: row.uid }, row.name),
              department,
              dateOfJoining: row.dateOfJoining,
              payrollMonth: formatPayrollMonth(shownYear, m.month),
              period: m,
              category: row.category,
              location,
              weeklyOffs: countSundaysInMonth(shownYear, m.month),
              holidays: holidaysByMonth[m.month - 1] ?? 0,
            })
          ),
          exportRow({
            sno: i + 1,
            employeeId: row.employeeId,
            name: nameFor("attendanceLeave", { uid: row.uid }, row.name),
            department,
            dateOfJoining: row.dateOfJoining,
            payrollMonth: "Total",
            period: row.totals,
            category: row.category,
            location,
            weeklyOffs: data?.importedYearly?.[row.uid]?.weeklyOffs ?? totalSundaysInYear(shownYear),
            holidays: data?.importedYearly?.[row.uid]?.holidays ?? holidaysByMonth.reduce((s, n) => s + n, 0),
          }),
        ]);
  }

  const exportFilenameBase = `leave-history-${shownMode === "month" ? `${shownYear}-${String(shownMonth).padStart(2, "0")}` : shownYear}`;

  function handleExportExcel() {
    downloadCSV(toCSV([EXPORT_HEADERS, ...buildExportRows()]), `${exportFilenameBase}.csv`);
  }

  // Renders the same register data as a landscape-fit HTML table and rasterizes
  // it into a real .pdf client-side (see htmlToPdf.ts) - no server round-trip,
  // same pipeline the resume/document-acknowledgement downloads already use.
  async function handleExportPdf() {
    setIsExportingPdf(true);
    try {
      const exportRows = buildExportRows();
      const title = `Leave History Register - ${data?.department?.name ?? ""} (${shownMode === "month" ? `${MONTH_NAMES[shownMonth - 1]} ${shownYear}` : shownYear})`;
      const tableHead = `<tr>${EXPORT_HEADERS.map((h) => `<th style="border:1px solid #999;background:#0a0a7a;color:#fff;padding:4px 6px;font-size:9px;white-space:nowrap;">${h}</th>`).join("")}</tr>`;
      const tableBody = exportRows
        .map(
          (r) =>
            `<tr>${r.map((c) => `<td style="border:1px solid #ccc;padding:4px 6px;font-size:9px;text-align:center;white-space:nowrap;">${c}</td>`).join("")}</tr>`
        )
        .join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial,Helvetica,sans-serif;margin:16px;}table{border-collapse:collapse;}</style></head><body><h3 style="margin:0 0 12px;text-align:center;">${title}</h3><table>${tableHead}${tableBody}</table></body></html>`;
      await renderHtmlToPdf(html, `${exportFilenameBase}.pdf`);
    } catch {
      toast({ variant: "destructive", title: "Unable to export PDF" });
    } finally {
      setIsExportingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {showCategoryFilter && (
            <SegmentedTabs value={category} onChange={(key) => setCategory(key as EffectiveLeaveCategory)} options={CATEGORY_TABS} />
          )}
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by employee code or name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
              autoComplete="off"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedTabs value={mode} onChange={(key) => setMode(key as "month" | "year")} options={MODE_TABS} />
          {mode === "month" && (
            <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
              <SelectTrigger className="w-40" aria-label="Month">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                {MONTH_NAMES.map((name, idx) => (
                  <SelectItem key={idx + 1} value={String(idx + 1)}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-28" aria-label="Year">
              <SelectValue placeholder="Year" />
            </SelectTrigger>
            <SelectContent>
              {YEARS.map((y) => (
                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* Last control of the filter group, as on every other converted
              screen - everything to its left is read when it is pressed. */}
          <Button size="sm" onClick={() => setApplied({ mode, year, month })} loading={isLoading}>
            <Search className="h-4 w-4 mr-1" />
            {applied ? "Reload" : "Load"}
          </Button>
        </div>
        {/* Exports are not filters - kept apart from them, hard right. */}
        <div className="flex items-center gap-3 ml-auto">
          <Button variant="outline" size="sm" onClick={handleExportExcel} disabled={rows.length === 0}>
            <FileSpreadsheet className="h-4 w-4 mr-1" />
            Excel
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleExportPdf()} loading={isExportingPdf} disabled={rows.length === 0}>
            <FileDown className="h-4 w-4 mr-1" />
            PDF
          </Button>
        </div>
      </div>

      {filtersMoved && (
        <p className="text-xs text-muted-foreground">Filters have changed since this was loaded. Choose Reload to apply them.</p>
      )}

      {!applied ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Choose a month or full year, then press Load.
        </div>
      ) : (
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 bg-muted animate-pulse rounded-lg" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<History className="h-6 w-6" />}
                title={
                  loadError
                    ? (loadError instanceof Error ? loadError.message : "Unable to load the leave register.")
                    : !data?.rows?.length
                    ? (emptyTitle ?? "No faculty with a login here yet")
                    : categoryRows.length === 0
                    ? `No ${EFFECTIVE_CATEGORY_LABELS[category]} found`
                    : `No results for "${search.trim()}"`
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <ReportTableHead monthColumn={shownMode === "year"} />
                <tbody>
                  {shownMode === "month"
                    ? (rows as LeaveHistoryReportRow[]).map((row, i) => (
                        <tr key={row.uid} className="hover:bg-muted/40">
                          <td className={td}>{i + 1}</td>
                          <td className={td}>{row.employeeId}</td>
                          <td className={`${td} text-left`}>
                            <Link href={`${employeeHrefBase}/${row.uid}`} className="text-primary hover:underline font-medium">
                              {nameFor("attendanceLeave", { uid: row.uid }, row.name)}
                            </Link>
                            {roleTag(row.role) && <span className="text-xs text-muted-foreground"> ({roleTag(row.role)})</span>}
                          </td>
                          <td className={td}>{row.category ? EFFECTIVE_CATEGORY_LABELS[row.category] : "-"}</td>
                          <PeriodCells period={row} weeklyOffs={countSundaysInMonth(shownYear, shownMonth)} holidays={data?.holidaysCount ?? 0} />
                        </tr>
                      ))
                    : (rows as LeaveYearlyReportRow[]).map((row, i) => (
                        <Fragment key={row.uid}>
                          {row.months.map((m, mi) => (
                            <tr key={m.month} className="hover:bg-muted/40">
                              {mi === 0 && (
                                <>
                                  <td rowSpan={13} className={td}>{i + 1}</td>
                                  <td rowSpan={13} className={td}>{row.employeeId}</td>
                                  <td rowSpan={13} className={`${td} text-left`}>
                                    <Link href={`${employeeHrefBase}/${row.uid}`} className="text-primary hover:underline font-medium">
                                      {nameFor("attendanceLeave", { uid: row.uid }, row.name)}
                                    </Link>
                                    {roleTag(row.role) && <span className="text-xs text-muted-foreground"> ({roleTag(row.role)})</span>}
                                  </td>
                                  <td rowSpan={13} className={td}>{row.category ? EFFECTIVE_CATEGORY_LABELS[row.category] : "-"}</td>
                                </>
                              )}
                              <td className={td}>{MONTH_NAMES[m.month - 1]}</td>
                              <PeriodCells period={m} weeklyOffs={countSundaysInMonth(shownYear, m.month)} holidays={data?.holidaysByMonth?.[m.month - 1] ?? 0} />
                            </tr>
                          ))}
                          <tr className="bg-muted/60 font-semibold">
                            <td className={td}>Total</td>
                            <PeriodCells period={row.totals} weeklyOffs={data?.importedYearly?.[row.uid]?.weeklyOffs ?? totalSundaysInYear(shownYear)} holidays={data?.importedYearly?.[row.uid]?.holidays ?? (data?.holidaysByMonth ?? []).reduce((s, n) => s + n, 0)} />
                          </tr>
                        </Fragment>
                      ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      )}
    </div>
  );
}
