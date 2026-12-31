"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { istDateKey } from "@/lib/attendance/istTime";
import { FREQUENT_FROM, REPORT_LIMIT, REPORT_MAX_DAYS, reportStatus, summarise, type ReportStatus } from "@/lib/gatePasses/report";
import { GATE_PASS_STATUS_LABELS, type GatePassView } from "@/lib/gatePasses/types";
import { dmy } from "@/lib/utils";
import { fetchCollegeReport } from "./api";
import { periodsText, timeRange } from "./format";
import { GatePassStatusBadge } from "./StatusBadge";

// Principal / Vice Principal: every gate pass of the college in a date range. Read only. The range is read once; the other
// filters work on the rows already here.

const ALL = "__ALL__";
const STATUSES = Object.keys(GATE_PASS_STATUS_LABELS) as ReportStatus[];
type Row = GatePassView & Record<string, unknown>;

const periodsOf = (p: GatePassView) => (p.periods?.length ? periodsText(p.periods.map((x) => x.period)) : "");

const COLUMNS: Column<Row>[] = [
  { key: "passDate", header: "Date", render: (p) => dmy(p.passDate) },
  { key: "studentName", header: "Student", render: (p) => <span className="block min-w-0"><span className="block font-medium">{p.studentName}</span><span className="text-xs text-muted-foreground">{p.rollNumber}</span></span> },
  { key: "rollNumber", header: "Regd. No", className: "hidden" },
  { key: "department", header: "Class", render: (p) => `${p.department}, Year ${p.year}, ${p.section}`, csvValue: (p) => `${p.department}, Year ${p.year}, ${p.section}`, hideOnMobile: true },
  { key: "periods", header: "Periods", render: (p) => <span className="block"><span className="block">{periodsOf(p)}</span><span className="text-xs text-muted-foreground">{timeRange(p.fromTime, p.toTime)}</span></span>, csvValue: (p) => `${periodsOf(p)} (${timeRange(p.fromTime, p.toTime)})` },
  { key: "reason", header: "Reason", hideOnMobile: true },
  { key: "status", header: "Status", render: (p) => <GatePassStatusBadge status={reportStatus(p)} />, csvValue: (p) => GATE_PASS_STATUS_LABELS[reportStatus(p)] },
  { key: "decidedBy", header: "Decided By", render: (p) => p.decidedBy?.name ?? "-", csvValue: (p) => p.decidedBy?.name ?? "", hideOnMobile: true },
  { key: "passNumber", header: "Pass No", render: (p) => p.passNumber ?? "-", csvValue: (p) => p.passNumber ?? "", hideOnMobile: true },
];

export function CollegeReport() {
  const [today] = useState(() => istDateKey(new Date()));
  const [range, setRange] = useState({ from: today, to: today }); // what is typed
  const [applied, setApplied] = useState(range); // what is loaded
  const [department, setDepartment] = useState(ALL);
  const [year, setYear] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["gate-passes", "report", applied.from, applied.to], queryFn: () => fetchCollegeReport(applied.from, applied.to), placeholderData: (prev) => prev,
  });

  const all = useMemo(() => data?.passes ?? [], [data]);
  const departments = useMemo(() => [...new Set(all.map((p) => p.department))].sort(), [all]);
  const years = useMemo(() => [...new Set(all.map((p) => p.year))].sort((a, b) => a - b), [all]);
  const rows = useMemo(() => all.filter((p) =>
    (department === ALL || p.department === department) && (year === ALL || p.year === Number(year)) && (status === ALL || reportStatus(p) === status)), [all, department, year, status]);
  const sum = useMemo(() => summarise(rows), [rows]);

  const tiles: [string, number][] = [
    ["Requests", sum.total], ["Approved", sum.byStatus.APPROVED], ["Pending", sum.byStatus.PENDING], ["Rejected", sum.byStatus.REJECTED],
    ["Cancelled or Revoked", sum.byStatus.CANCELLED + sum.byStatus.REVOKED], ["Expired (Not Decided)", sum.byStatus.EXPIRED],
  ];
  const rangeText = applied.from === applied.to ? dmy(applied.from) : `${dmy(applied.from)} to ${dmy(applied.to)}`;

  function load() {
    if (range.from === applied.from && range.to === applied.to) void refetch(); else setApplied(range);
  }

  return (
    <div className="space-y-6">
      <FilterBar loading={isFetching} count={error ? null : `${rows.length} gate pass${rows.length === 1 ? "" : "es"}, ${rangeText}`}
        actions={<Button size="sm" onClick={load} disabled={!range.from || !range.to || isFetching}>Load</Button>}>
        <FilterField label="From Date"><Input type="date" value={range.from} max={range.to || today} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></FilterField>
        <FilterField label="To Date"><Input type="date" value={range.to} min={range.from || undefined} max={today} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></FilterField>
        <FilterField label="Department">
          <Select value={department} onValueChange={setDepartment}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All Departments</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
        </FilterField>
        <FilterField label="Year">
          <Select value={year} onValueChange={setYear}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All Years</SelectItem>{years.map((y) => <SelectItem key={y} value={String(y)}>Year {y}</SelectItem>)}</SelectContent></Select>
        </FilterField>
        <FilterField label="Status">
          <Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All Statuses</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{GATE_PASS_STATUS_LABELS[s]}</SelectItem>)}</SelectContent></Select>
        </FilterField>
      </FilterBar>
      <p className="text-xs text-muted-foreground">Select at most {REPORT_MAX_DAYS} days at a time. The app does not record whether a student actually left.</p>

      {error ? (
        <p className="text-sm text-destructive" role="alert">{error instanceof Error ? error.message : "Unable to load the report."}</p>
      ) : (
        <>
          {data?.truncated && <p className="text-sm text-destructive" role="alert">These dates hold more than {REPORT_LIMIT} gate passes, so the figures below are not complete. Select fewer days.</p>}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
            {tiles.map(([label, n]) => <Card key={label} className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold tabular-nums">{n}</p></Card>)}
          </div>

          {sum.total > 0 && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="min-w-0 p-4">
                <h2 className="text-base font-medium">By Department</h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Department</th><th className="px-3 py-2 text-right font-medium">Requests</th><th className="px-3 py-2 text-right font-medium">Used</th><th className="py-2 pl-3 text-right font-medium">Not Decided</th></tr></thead>
                    <tbody className="divide-y">{sum.departments.map((d) => <tr key={d.department}><td className="py-2 pr-3">{d.department}</td><td className="px-3 py-2 text-right tabular-nums">{d.total}</td><td className="px-3 py-2 text-right tabular-nums">{d.used}</td><td className="py-2 pl-3 text-right tabular-nums">{d.notDecided}</td></tr>)}</tbody>
                  </table>
                </div>
              </Card>
              <Card className="min-w-0 p-4">
                <h2 className="text-base font-medium">Frequent Students</h2>
                <p className="text-xs text-muted-foreground">{FREQUENT_FROM} or more used passes in these dates</p>
                {sum.frequent.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No student has {FREQUENT_FROM} or more.</p> : (
                  <ul className="mt-3 max-h-80 divide-y overflow-y-auto text-sm">
                    {sum.frequent.map((s) => (
                      <li key={s.studentId} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0"><span className="block font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.rollNumber}, {s.department}, Year {s.year}, {s.section}</span></span>
                        <span className="tabular-nums">{s.used} passes</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}

          <DataTable<Row> data={rows as Row[]} columns={COLUMNS} isLoading={isFetching && !data} keyExtractor={(p) => p.id}
            searchPlaceholder="Search name, Regd. No or reason" searchKeys={["studentName", "rollNumber", "reason"]}
            emptyTitle="No gate passes" emptyDescription={`No gate passes match for ${rangeText}.`} csvFilename={`gate-passes-${applied.from}-to-${applied.to}`} />
        </>
      )}
    </div>
  );
}
