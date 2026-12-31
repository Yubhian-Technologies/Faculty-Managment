"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Download, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import {
  dayGroups, figuresOf, monthFigures, monthName, permissionsWithin, subjectFigures, sumFigures, within,
  type Figures, type PeriodRow, type PermissionRow,
} from "@/lib/mentoring/attendanceView";
import { classesNeeded } from "@/lib/studentAttendance/sectionReportExport";
import { dmy } from "@/lib/utils";
import { getJson } from "./record/recordApi";

// A counselee's attendance, in detail: By Subject (with absences and permissions), Day by Day, By Month and the
// Permissions taken. One request per semester; the date and subject filters and the views are worked out here.

interface Subject { subjectId: string; code: string; name: string; held: number; attended: number }
interface AttendanceData {
  semesters: { semester: number; label: string }[];
  scope: { label: string; from: string | null; to: string | null };
  subjects: Subject[];
  periods: PeriodRow[];
  permissions: PermissionRow[] | null;
}

type View = "subjects" | "days" | "months" | "permissions";
const VIEWS: { key: View; label: string }[] = [
  { key: "subjects", label: "By Subject" }, { key: "days", label: "Day by Day" }, { key: "months", label: "By Month" }, { key: "permissions", label: "Permissions" },
];
type MarkFilter = "all" | "absent" | "permission";
const ALL = "all";
const LOW = 75;

const MARK_TONE = {
  present: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300",
  absent: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300",
  permission: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
};
const kindOf = (p: PeriodRow) => (p.permission ? "permission" : p.mark === "ABSENT" ? "absent" : "present");
const KIND_LABEL = { present: "Present", absent: "Absent", permission: "Permission" };

const pct = (p: number | null) => (p == null ? "-" : `${p.toFixed(1)}%`);
const low = (p: number | null) => p != null && p < LOW;
const daysAgo = (n: number) => new Date(Date.parse(`${istDateKey()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const datesText = (dates: string[]) => (dates.length === 1 ? dmy(dates[0]) : `${dmy(dates[0])} to ${dmy(dates[dates.length - 1])} (${dates.length} days)`);

export function MenteeAttendanceReport({ api, student, fileName }: { api: string; student: string; fileName: string }) {
  const [semester, setSemester] = useState("current");
  const [state, setState] = useState<{ key: string; data: AttendanceData | null; error: string }>({ key: "", data: null, error: "" });
  const [view, setView] = useState<View>("subjects");
  const [dateChoice, setDateChoice] = useState(ALL);
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [subject, setSubject] = useState(ALL);
  const [marks, setMarks] = useState<MarkFilter>("all");

  const url = `${api}?part=attendance${semester === "current" ? "" : `&semester=${semester}`}`;
  useEffect(() => {
    let live = true;
    getJson<AttendanceData>(url)
      .then((data) => { if (live) setState({ key: url, data, error: "" }); })
      .catch((e: Error) => { if (live) setState((s) => ({ key: url, data: s.data, error: e.message })); });
    return () => { live = false; };
  }, [url]);
  const { data } = state;
  const loading = state.key !== url;
  const error = loading ? "" : state.error;

  const [from, to] = dateChoice === "7" ? [daysAgo(6), ""]
    : dateChoice === "30" ? [daysAgo(29), ""]
      : dateChoice === "custom" ? [custom.from, custom.to]
        : dateChoice === ALL ? ["", ""] : [`${dateChoice}-01`, `${dateChoice}-31`];
  const narrowed = !!(from || to);

  const months = useMemo(() => [...new Set((data?.periods ?? []).map((p) => p.date.slice(0, 7)))].sort().reverse(), [data]);
  const inDates = useMemo(() => (data?.periods ?? []).filter((p) => within(p.date, from, to)), [data, from, to]);
  const bySubject = useMemo(() => new Map((data?.subjects ?? []).map((s) => [s.subjectId, s])), [data]);
  const rows = useMemo(() => subjectFigures(data?.subjects ?? [], inDates, narrowed), [data, inDates, narrowed]);
  const shownRows = subject === ALL ? rows : rows.filter((r) => r.subjectId === subject);
  const total = sumFigures(shownRows);
  const shownPeriods = subject === ALL ? inDates : inDates.filter((p) => p.subjectId === subject);
  const days = dayGroups(marks === "all" ? shownPeriods : shownPeriods.filter((p) => kindOf(p) === marks));
  const monthRows = monthFigures(shownPeriods);
  const permissions = data?.permissions ? permissionsWithin(data.permissions, from, to) : null;
  const need = classesNeeded(total.attended, total.held, LOW);
  const code = (id: string) => bySubject.get(id)?.code || bySubject.get(id)?.name || "Subject";
  const rangeText = !data ? "" : narrowed ? `${from ? dmy(from) : "Start"} to ${to ? dmy(to) : "today"}` : data.scope.from && data.scope.to ? `${dmy(data.scope.from)} to ${dmy(data.scope.to)}` : "";

  // ── downloads ──────────────────────────────────────────────────────────────
  const subtitle = `${student} · ${data?.scope.label ?? ""}${rangeText ? ` · ${rangeText}` : ""}${subject === ALL ? "" : ` · ${code(subject)}`}`;
  const figureCells = (f: Figures) => [f.held, f.attended, f.absent, f.permission, pct(f.percent)];
  const figureHeads = ["Held", "Attended", "Absent", "Permission", "%"];
  const tables: Record<View, { title: string; headers: string[]; rows: (string | number)[][] }> = {
    subjects: { title: "Attendance by Subject", headers: ["Subject", ...figureHeads], rows: [...shownRows.map((r) => [`${r.code} ${r.name}`, ...figureCells(r)]), ["Overall", ...figureCells(total)]] },
    days: { title: "Day by Day Attendance", headers: ["Date", "Period", "Subject", "Status"], rows: days.flatMap((d) => d.periods.map((p) => [dmy(d.date), p.periodNumber ?? "-", code(p.subjectId), KIND_LABEL[kindOf(p)]])) },
    months: { title: "Attendance by Month", headers: ["Month", ...figureHeads, "Days Absent"], rows: monthRows.map((m) => [monthName(m.month), ...figureCells(m), m.daysAbsent]) },
    permissions: { title: "Permissions", headers: ["Dates", "Periods", "Type", "Title", "Approved By"], rows: (permissions ?? []).map((p) => [datesText(p.dates), p.periods, p.category, p.title, p.approvedBy]) },
  };

  async function download(kind: "xlsx" | "pdf") {
    try {
      const out = await import("@/lib/attendance/tableExport");
      if (kind === "xlsx") {
        await out.downloadMultiTableXlsx({ title: "Counselee Attendance Report", subtitle, sheetName: "Attendance", sections: VIEWS.map((v) => ({ heading: tables[v.key].title, headers: tables[v.key].headers, rows: tables[v.key].rows })) }, `Attendance_${fileName}.xlsx`);
      } else {
        await out.downloadTablePdf({ title: tables[view].title, subtitle, headers: tables[view].headers, rows: tables[view].rows }, `Attendance_${fileName}.pdf`);
      }
    } catch (e) {
      console.error(e);
      toast({ variant: "destructive", title: "Unable to download the report." });
    }
  }

  const tiles = [
    { label: "Overall", value: pct(total.percent), sub: `${total.attended} of ${total.held} periods`, tone: low(total.percent) ? "text-red-600" : "" },
    { label: "Absent", value: String(total.absent), sub: "periods" },
    { label: "Permission", value: String(total.permission), sub: permissions && subject === ALL ? `periods · ${permissions.length} permission${permissions.length === 1 ? "" : "s"}` : "periods" },
    { label: `To Reach ${LOW}%`, value: need ? String(need) : "-", sub: need ? "more classes without a miss" : total.held ? `at or above ${LOW}%` : "no classes", tone: need ? "text-amber-700" : "" },
  ];

  const th = "px-3 py-2 font-medium";
  const td = "px-3 py-2";
  const num = `${td} text-right tabular-nums`;
  const figureRow = (f: Figures) => (
    <>
      <td className={num}>{f.held}</td>
      <td className={num}>{f.attended}</td>
      <td className={num}>{f.absent}</td>
      <td className={num}>{f.permission}</td>
      <td className={`${num} ${low(f.percent) ? "font-medium text-red-600" : ""}`}>{pct(f.percent)}</td>
    </>
  );
  const figureHead = figureHeads.map((h) => <th key={h} className={`${th} text-right`}>{h}</th>);
  const none = (text: string) => <p className="px-3 py-8 text-center text-sm text-muted-foreground">{text}</p>;

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Select value={semester} onValueChange={(v) => { setSemester(v); setDateChoice(ALL); setSubject(ALL); }}>
          <SelectTrigger className="sm:w-56" aria-label="Semester"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="current">Current semester (till now)</SelectItem>
            {(data?.semesters ?? []).map((o) => <SelectItem key={o.semester} value={String(o.semester)}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={dateChoice} onValueChange={setDateChoice}>
          <SelectTrigger className="sm:w-44" aria-label="Dates"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All dates</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            {months.map((m) => <SelectItem key={m} value={m}>{monthName(m)}</SelectItem>)}
            <SelectItem value="custom">Custom dates</SelectItem>
          </SelectContent>
        </Select>
        {dateChoice === "custom" && (
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" aria-label="To date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          </div>
        )}
        <Select value={subject} onValueChange={setSubject}>
          <SelectTrigger className="sm:w-52" aria-label="Subject"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All subjects</SelectItem>
            {(data?.subjects ?? []).map((s) => <SelectItem key={s.subjectId} value={s.subjectId}>{s.code || s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex gap-2 sm:ml-auto">
          <Button variant="outline" size="sm" disabled={!data || loading} onClick={() => void download("xlsx")}><FileSpreadsheet className="mr-1.5 h-4 w-4" />Excel</Button>
          <Button variant="outline" size="sm" disabled={!data || loading} onClick={() => void download("pdf")}><Download className="mr-1.5 h-4 w-4" />PDF</Button>
        </div>
      </div>
      {data && <p className="text-sm text-muted-foreground">{data.scope.label}{rangeText ? ` · ${rangeText}` : ""}</p>}

      {loading && <p className="py-6 text-sm text-muted-foreground">Loading…</p>}
      {error && <p className="py-6 text-sm text-muted-foreground">{error}</p>}
      {data && !loading && !error && (data.subjects.length === 0 ? <p className="py-6 text-sm text-muted-foreground">No attendance has been marked in this period.</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-xl border bg-card px-4 py-3">
                <p className="text-xs text-muted-foreground">{t.label}</p>
                <p className={`text-xl font-bold tabular-nums ${t.tone ?? ""}`}>{t.value}</p>
                <p className="text-xs text-muted-foreground">{t.sub}</p>
              </div>
            ))}
          </div>

          <div className="no-scrollbar flex gap-1 overflow-x-auto" role="tablist" aria-label="Attendance views">
            {VIEWS.map((v) => (
              <Button key={v.key} role="tab" aria-selected={view === v.key} size="sm" variant={view === v.key ? "default" : "outline"} className="shrink-0" onClick={() => setView(v.key)}>
                {v.label}
              </Button>
            ))}
          </div>

          <Card>
            <CardContent className="overflow-x-auto p-0">
              {view === "subjects" && (shownRows.length === 0 ? none("No classes held in these dates.") : (
                <table className="w-full text-sm">
                  <thead className="border-b text-left text-muted-foreground"><tr><th className={th}>Subject</th>{figureHead}</tr></thead>
                  <tbody className="divide-y">
                    {shownRows.map((r) => (
                      <tr key={r.subjectId} className="hover:bg-muted/50">
                        <td className={td}>
                          <button type="button" className="group flex items-center gap-1 text-left" title="See every class of this subject" onClick={() => { setSubject(r.subjectId); setView("days"); }}>
                            <span><span className="font-medium">{r.code}</span> <span className="text-muted-foreground">{r.name}</span></span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
                          </button>
                        </td>
                        {figureRow(r)}
                      </tr>
                    ))}
                    <tr className="font-semibold"><td className={td}>Overall</td>{figureRow(total)}</tr>
                  </tbody>
                </table>
              ))}

              {view === "days" && (
                <div>
                  <div className="flex flex-wrap gap-2 border-b px-3 py-2">
                    {(["all", "absent", "permission"] as const).map((m) => (
                      <Button key={m} size="sm" variant={marks === m ? "secondary" : "ghost"} aria-pressed={marks === m} onClick={() => setMarks(m)}>
                        {m === "all" ? `All (${figuresOf(shownPeriods).held})` : `${KIND_LABEL[m]} (${shownPeriods.filter((p) => kindOf(p) === m).length})`}
                      </Button>
                    ))}
                  </div>
                  {days.length === 0 ? none("No classes match these filters.") : (
                    <ul className="divide-y">
                      {days.map((d) => (
                        <li key={d.date} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start">
                          <span className="w-32 shrink-0 text-sm font-medium tabular-nums">{dmy(d.date)}
                            <span className="block text-xs font-normal text-muted-foreground">{new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" })}</span>
                          </span>
                          <span className="flex min-w-0 flex-wrap gap-1.5">
                            {d.periods.map((p, i) => (
                              <span key={i} title={`${bySubject.get(p.subjectId)?.name ?? ""} · ${KIND_LABEL[kindOf(p)]}`} className={`rounded-md border px-2 py-1 text-xs font-medium ${MARK_TONE[kindOf(p)]}`}>
                                {p.periodNumber ? `P${p.periodNumber} · ` : ""}{code(p.subjectId)} · {KIND_LABEL[kindOf(p)]}
                              </span>
                            ))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {view === "months" && (monthRows.length === 0 ? none("No classes held in these dates.") : (
                <table className="w-full text-sm">
                  <thead className="border-b text-left text-muted-foreground"><tr><th className={th}>Month</th>{figureHead}<th className={`${th} text-right`}>Days Absent</th></tr></thead>
                  <tbody className="divide-y">
                    {monthRows.map((m) => (
                      <tr key={m.month}><td className={`${td} font-medium`}>{monthName(m.month)}</td>{figureRow(m)}<td className={num}>{m.daysAbsent}</td></tr>
                    ))}
                  </tbody>
                </table>
              ))}

              {view === "permissions" && (permissions === null ? none("Unable to load the permissions. Refresh the page to try again.")
                : permissions.length === 0 ? none("No permissions taken in these dates.") : (
                  <ul className="divide-y">
                    {permissions.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
                          <span className="min-w-0">
                            <span className="block text-sm font-medium">{p.title}</span>
                            <span className="block text-xs text-muted-foreground">{p.category}{p.approvedBy ? ` · Approved by ${p.approvedBy}` : ""}{p.revoked ? " · Revoked later" : ""}</span>
                          </span>
                          <span className="text-right text-sm tabular-nums">{datesText(p.dates)}<span className="block text-xs text-muted-foreground">{p.periods}</span></span>
                      </li>
                    ))}
                  </ul>
                ))}
            </CardContent>
          </Card>
        </>
      ))}
    </div>
  );
}
