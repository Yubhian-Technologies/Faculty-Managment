"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { downloadFacultyMonthlyPdf, downloadIndividualMonthlyPdf } from "@/lib/facultyMonthlyReport/pdf";
import { downloadAttendanceRegisterPdf } from "@/lib/facultyMonthlyReport/registerPdf";
import type { AttendanceRegister } from "@/lib/facultyMonthlyReport/register";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { classText, permissionText, type IndividualReport } from "@/lib/facultyMonthlyReport/individual";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { downloadCSV, toCSV } from "@/lib/utils/csv";
import { istDateKey } from "@/lib/attendance/istTime";
import { flatHeader, REPORT_COLUMNS, totalsRow, type FacultyMonthlyRow } from "@/lib/facultyMonthlyReport/rules";

interface Meta { departments: string[]; canPickAll: boolean }
interface Loaded { year: number; month: number; department: string; rows: FacultyMonthlyRow[]; notes: string[] }

const ALL = "__all__";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to load the report.");
  return json;
}

// Per faculty member for one month: attendance, leave, permissions, classes posted. Department and month are chosen
// and loaded; Role and Search then narrow what is on screen, and both downloads hold exactly the rows shown.
export function FacultyMonthlyReportView() {
  const { nameFor } = useFacultyDisplayNames();
  const { collegeInfo } = useCollegeInfo();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [month, setMonth] = useState(() => istDateKey().slice(0, 7));
  const [department, setDepartment] = useState(ALL);
  const [data, setData] = useState<Loaded | null>(null);
  const [role, setRole] = useState(ALL);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  // The query the report on screen was loaded with - the register is fetched for exactly that.
  const [loadedQuery, setLoadedQuery] = useState("");
  const [registerBusy, setRegisterBusy] = useState(false);
  const [person, setPerson] = useState<{ row: FacultyMonthlyRow; report: IndividualReport | null; loading: boolean } | null>(null);

  useEffect(() => {
    getJson<Meta>("/api/college/faculty-monthly-report?meta=1")
      .then((m) => {
        setMeta(m);
        // An HOD with one department opens straight on it; a Principal picks.
        if (!m.canPickAll && m.departments.length === 1) setDepartment(m.departments[0]);
      })
      .catch((err) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the report." }));
  }, []);

  async function load() {
    const [y, m] = month.split("-").map(Number);
    if (!y || !m) { toast({ variant: "destructive", title: "Select a month." }); return; }
    setLoading(true);
    try {
      const p = new URLSearchParams({ year: String(y), month: String(m) });
      if (department !== ALL) p.set("department", department);
      setData(await getJson<Loaded>(`/api/college/faculty-monthly-report?${p}`));
      setLoadedQuery(p.toString());
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the report." });
    } finally {
      setLoading(false);
    }
  }

  async function openPerson(row: FacultyMonthlyRow) {
    if (!data) return;
    setPerson({ row, report: null, loading: true });
    try {
      const report = await getJson<IndividualReport>(`/api/college/faculty-monthly-report/${row.uid}?year=${data.year}&month=${data.month}`);
      setPerson({ row, report, loading: false });
    } catch (err) {
      setPerson(null);
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the report." });
    }
  }
  async function downloadPersonPdf() {
    if (!person?.report) return;
    try {
      await downloadIndividualMonthlyPdf({
        college: collegeInfo ?? undefined, report: person.report, monthLabel, displayName: displayName(person.row),
        filename: `faculty-report-${person.row.name.replace(/[^A-Za-z0-9]+/g, "-")}-${month}`,
      });
    } catch {
      toast({ variant: "destructive", title: "Unable to download the report." });
    }
  }

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => (role === ALL || r.role === role) && (!q || r.name.toLowerCase().includes(q)));
  }, [data, role, search]);

  const displayName = (r: FacultyMonthlyRow) => nameFor("attendanceLeave", { facultyId: r.uid }, r.name);
  const monthLabel = data ? `${MONTHS[data.month - 1]} ${data.year}` : "";
  const filterLine = () =>
    [monthLabel, data?.department, role !== ALL ? role : "", search.trim() ? `"${search.trim()}"` : ""].filter(Boolean).join(" - ");

  const headers = REPORT_COLUMNS.map(flatHeader);
  const body = (): (string | number)[][] => [
    ...rows.map((r) => REPORT_COLUMNS.map((c, i) => (i === 0 ? displayName(r) : c.value(r)))),
    totalsRow(rows),
  ];

  async function downloadXlsx() {
    try {
      await downloadTableXlsx({ title: "Faculty Monthly Report", subtitle: filterLine(), headers, rows: body() }, `faculty-monthly-report-${month}`);
    } catch {
      toast({ variant: "destructive", title: "Unable to download the report." });
    }
  }
  async function downloadPdf() {
    try {
      await downloadFacultyMonthlyPdf({ college: collegeInfo ?? undefined, subtitle: filterLine(), rows: body(), filename: `faculty-monthly-report-${month}` });
    } catch {
      toast({ variant: "destructive", title: "Unable to download the report." });
    }
  }
  // The Attendance Register (the printed register book: FN / AN per day), for the people shown on screen.
  async function downloadRegister() {
    if (!loadedQuery) return;
    setRegisterBusy(true);
    try {
      const register = await getJson<AttendanceRegister>(`/api/college/faculty-monthly-report?${loadedQuery}&view=register`);
      const shown = new Set(rows.map((r) => r.uid));
      const departments = register.departments
        .map((d) => ({ ...d, people: d.people.filter((p) => shown.has(p.uid)) }))
        .filter((d) => d.people.length > 0);
      if (departments.length === 0) { toast({ variant: "destructive", title: "Unable to download the register.", description: "No one on screen to put in it." }); return; }
      await downloadAttendanceRegisterPdf({
        college: collegeInfo ?? undefined,
        register: { ...register, departments },
        nameOf: (uid, name) => nameFor("attendanceLeave", { facultyId: uid }, name),
        filename: `attendance-register-${month}`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to download the register.", description: err instanceof Error ? err.message : undefined });
    } finally {
      setRegisterBusy(false);
    }
  }
  function downloadCsvFile() {
    downloadCSV(toCSV([headers, ...body().map((r) => r.map(String))]), `faculty-monthly-report-${month}.csv`);
  }

  // Header cells grouped (Attendance, Leave Taken, ...) over their columns.
  const groups = REPORT_COLUMNS.reduce<{ name: string; span: number }[]>((acc, c) => {
    const last = acc[acc.length - 1];
    if (last && last.name === c.group) last.span++;
    else acc.push({ name: c.group, span: 1 });
    return acc;
  }, []);
  const total = totalsRow(rows);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Faculty Monthly Report"
        description="Attendance, leave, permissions and classes posted for each faculty member in a month. Filter the report, then download exactly what is shown."
      />
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-2">
            <Label htmlFor="fmr-month">Month</Label>
            <Input id="fmr-month" type="month" max={istDateKey().slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value)} className="w-44" />
          </div>
          <div className="space-y-2">
            <Label>Department</Label>
            <Select value={department} onValueChange={setDepartment} disabled={!meta}>
              <SelectTrigger className="w-64"><SelectValue placeholder="Department" /></SelectTrigger>
              <SelectContent>
                {(meta?.canPickAll || (meta?.departments.length ?? 0) > 1) && <SelectItem value={ALL}>{meta?.canPickAll ? "All Departments" : "All My Departments"}</SelectItem>}
                {(meta?.departments ?? []).map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={load} disabled={loading || !meta}>{loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Load Report</Button>
          {meta?.canPickAll && department === ALL && <span className="pb-2 text-xs text-muted-foreground">The whole college can take a minute to load.</span>}
        </CardContent>
      </Card>

      {data && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={role} onValueChange={setRole}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All</SelectItem>
                    <SelectItem value="Faculty">Faculty</SelectItem>
                    <SelectItem value="HOD">HOD</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="fmr-search">Search</Label>
                <Input id="fmr-search" placeholder="Faculty name" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />
              </div>
              <span className="pb-2 text-sm text-muted-foreground">{monthLabel} - {rows.length} of {data.rows.length}</span>
              <div className="ml-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={downloadRegister} disabled={rows.length === 0 || registerBusy}>{registerBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" />}Attendance Register</Button>
                <Button variant="outline" size="sm" onClick={downloadPdf} disabled={rows.length === 0}><Download className="mr-1 h-4 w-4" />PDF</Button>
                <Button variant="outline" size="sm" onClick={downloadXlsx} disabled={rows.length === 0}><Download className="mr-1 h-4 w-4" />Excel</Button>
                <Button variant="outline" size="sm" onClick={downloadCsvFile} disabled={rows.length === 0}><Download className="mr-1 h-4 w-4" />CSV</Button>
              </div>
            </div>
            {data.notes.map((n) => <p key={n} className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">{n}</p>)}

            {rows.length === 0 ? (
              <EmptyState title="No faculty found" description="No one matches these filters for this month." />
            ) : (
              <div className="max-h-[65vh] overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-muted text-left">
                    <tr>{groups.map((g, i) => <th key={i} colSpan={g.span} className="border-b border-l p-2 text-center first:border-l-0">{g.name}</th>)}</tr>
                    <tr>{REPORT_COLUMNS.map((c) => <th key={flatHeader(c)} className="whitespace-nowrap p-2">{c.label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.uid} className="border-t">
                        {REPORT_COLUMNS.map((c, i) => (
                          <td key={flatHeader(c)} className={`whitespace-nowrap p-2 ${i > 2 ? "text-right tabular-nums" : ""}`}>{i === 0 ? <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => openPerson(r)}>{displayName(r)}</button> : c.value(r)}</td>
                        ))}
                      </tr>
                    ))}
                    <tr className="sticky bottom-0 border-t bg-muted font-medium">
                      {total.map((v, i) => <td key={i} className={`whitespace-nowrap p-2 ${i > 2 ? "text-right tabular-nums" : ""}`}>{v}</td>)}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Working Days exclude holidays and Sundays not worked. Leave is in days as in the Leave History register (Total Leave leaves out On Duty).
              Permissions: Approved = approved short permissions dated in the month, Hours = their total time, Standing = Attendance Permissions active in the month.
              Classes count only submitted student attendance posted by the person. Click a name for that person&apos;s day-by-day report.
            </p>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!person} onOpenChange={(o) => !o && setPerson(null)}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-hidden">
          <DialogHeader>
            <DialogTitle>{person ? `${displayName(person.row)} - ${monthLabel}` : ""}</DialogTitle>
          </DialogHeader>
          {!person?.report ? (
            <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{person.report.person.role}, {person.report.person.department || "-"}</span>
                <span>Present {person.report.summary.present} - Waiting for HOD {person.report.summary.pending} - Absent (LOP) {person.report.summary.absent} - Leave {person.report.summary.leaveTotal} - Permissions {person.report.summary.permissions.approved} - Classes {person.report.summary.classes.conducted}</span>
                <Button size="sm" className="ml-auto" onClick={downloadPersonPdf}><Download className="mr-1 h-4 w-4" />PDF</Button>
              </div>
              <div className="max-h-[60vh] overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted text-left">
                    <tr>{["Date", "Day", "Attendance", "In", "Out", "Leave / Permission", "Classes Posted"].map((h) => <th key={h} className="whitespace-nowrap p-2">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {person.report.days.map((d) => (
                      <tr key={d.date} className={`border-t align-top ${d.status === "Holiday" ? "bg-muted/40 text-muted-foreground" : ""}`}>
                        <td className="whitespace-nowrap p-2">{`${d.date.slice(8)}/${d.date.slice(5, 7)}/${d.date.slice(0, 4)}`}</td>
                        <td className="p-2">{d.weekday}</td>
                        <td className="whitespace-nowrap p-2">{d.status || "-"}{d.late ? " (Late)" : ""}</td>
                        <td className="p-2">{d.checkIn || "-"}</td>
                        <td className="p-2">{d.checkOut || "-"}</td>
                        <td className="p-2">{[d.leave, ...d.permissions.map(permissionText)].filter(Boolean).join("; ") || "-"}</td>
                        <td className="p-2">{d.classes.length ? <><span className="font-medium">{d.classes.length}</span>: {d.classes.map(classText).join("; ")}</> : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
