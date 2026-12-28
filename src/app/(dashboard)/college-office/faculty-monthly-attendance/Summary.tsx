"use client";

import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import type { SummaryRow } from "@/lib/faculty/staffSummary";
import { filterStaff, inView, StaffFilterRow, type StaffFilters, type StaffView } from "./filters";
import type { RecordMode } from "./leaveEntries";

// Month or year totals per person, with an Excel download. Only recorded days are counted.

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const HEADERS = ["Employee ID", "Name", "Department", "Staff Group", "Working Days", "Recorded Days", "Present", "Absent", "Half Days", "CL", "SL", "EL", "On Duty", "Loss of Pay", "CL Balance", "SL Balance", "EL Balance"];

// The leave summary leaves out the attendance counts.
const ATTENDANCE_ONLY = new Set(["Working Days", "Recorded Days", "Present", "Absent", "Half Days"]);
const headersFor = (mode: RecordMode) => HEADERS.filter((h) => mode === "attendance" || !ATTENDANCE_ONLY.has(h));
const cellsFor = (mode: RecordMode, r: SummaryRow) => cells(r).filter((_, i) => mode === "attendance" || !ATTENDANCE_ONLY.has(HEADERS[i]));

function cells(r: SummaryRow): (string | number)[] {
  const recorded = r.recordedDays > 0;
  return [
    r.employeeId, r.name, r.department, r.groupLabel, r.workingDays,
    recorded ? r.recordedDays : "Not Updated",
    ...(recorded ? [r.present, r.absent, r.halfDays] : ["-", "-", "-"]),
    r.leave.CL ?? 0, r.leave.SL ?? 0, r.leave.EL ?? 0, r.leave.OD ?? 0, r.lopDays,
    r.balance.CL ?? "-", r.balance.SL ?? "-", r.balance.EL ?? "-",
  ];
}

export function Summary({ mode, view, filters, onFilters }: { mode: RecordMode; view: StaffView; filters: StaffFilters; onFilters: (f: StaffFilters) => void }) {
  const [range, setRange] = useState("month");
  const [month, setMonth] = useState(thisMonth);
  const [year, setYear] = useState(() => thisMonth().slice(0, 4));
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [error, setError] = useState("");
  const period = range === "month" ? month : year;

  const load = useCallback(async (p: string) => {
    setRows(null); setError("");
    try {
      const res = await fetch(`/api/college/faculty-monthly-attendance?summary=${p}`, { cache: "no-store" });
      const body = (await res.json()) as { rows?: SummaryRow[]; error?: string };
      if (!res.ok || !body.rows) throw new Error(body.error ?? "Unable to load the summary.");
      setRows(body.rows);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load the summary."); }
  }, []);

  useEffect(() => { if (/^\d{4}(-\d{2})?$/.test(period)) void load(period); }, [period, load]);

  const people = inView(rows ?? [], view);
  const shown = filterStaff(people, filters);

  async function download() {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Summary", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
    sheet.addRows([headersFor(mode), ...shown.map((r) => cellsFor(mode, r))]);
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((c, i) => { c.width = [14, 32, 28, 24][i] ?? 14; });
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${view.file}-${mode}-summary-${period}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{mode === "leave" ? "Leave Summary" : "Summary"}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedTabs options={[{ key: "month", label: "Month" }, { key: "year", label: "Year" }]} value={range} onChange={setRange} />
          {range === "month" ? (
            <div className="space-y-1">
              <Label htmlFor="summary-month">Month</Label>
              <Input id="summary-month" type="month" className="w-44" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-1">
              <Label htmlFor="summary-year">Year</Label>
              <Input id="summary-year" type="number" className="w-32" value={year} max={thisMonth().slice(0, 4)} onChange={(e) => setYear(e.target.value)} />
            </div>
          )}
          <Button variant="outline" disabled={!shown.length} onClick={() => void download()}><Download className="mr-2 h-4 w-4" />Download Excel</Button>
        </div>

        {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={onFilters} />}
        {error && <p className="text-destructive">{error}</p>}
        {!rows && !error && <p className="text-muted-foreground">Loading...</p>}
        {rows && !shown.length && <p className="text-muted-foreground">No staff to show.</p>}

        {!!shown.length && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  {headersFor(mode).map((h) => <th key={h} className="whitespace-nowrap p-2 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((r) => (
                  <tr key={r.employeeId}>
                    {cellsFor(mode, r).map((v, i) => <td key={i} className={i < 4 ? "whitespace-nowrap p-2" : "p-2 tabular-nums"}>{v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
