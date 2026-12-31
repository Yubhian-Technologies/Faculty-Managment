"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/EmptyState";
import { toast } from "@/hooks/useToast";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { downloadTableDocx, downloadTablePdf, downloadTableXlsx, type TableExport } from "@/lib/attendance/tableExport";
import type { Department } from "@/types";
import { classOptions, type ClassRow } from "@/lib/studentAttendance/classFilter";
import { romanYear } from "@/lib/students/strength/config";
import { dmy } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { shortDM } from "@/components/attendance/NotMarkedMatrixShared";

interface DayStatusSummary {
  periods: number;
  notMarked: number;
  pending: number;
}

interface AllRow {
  facultyId: string;
  name: string;
  department: string;
  totalPeriods: number;
  onTime: number;
  late: number;
  notMarked: number;
  pending: number;
  byDate?: Record<string, DayStatusSummary>;
}
interface AllResult { dates: string[]; rows: AllRow[] }

const ALL = "__all__";

// Department / Course / Year / Section filters, then a daily or period query. The
// report lists the faculty teaching the chosen classes ("All" everywhere = every
// faculty member) with their periods and how many were not posted. Department is
// scoped to an HOD's own department(s) when hodScoped.
export function FacultyNotPostedView({
  title = "Pending Faculty Attendance Reports",
  description = "Faculty who have not posted student attendance for the selected day or period.",
  hodScoped,
}: {
  title?: string;
  description?: string;
  hodScoped?: boolean;
}) {
  // Settings > Website Display Name > "Attendance and leave": names shown (and exported) as Display Names - display only.
  const { nameFor } = useFacultyDisplayNames();
  const [date, setDate] = useState(() => istDateKey());
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [course, setCourse] = useState(ALL);
  const [year, setYear] = useState(ALL);
  const [sectionId, setSectionId] = useState(ALL);

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [data, setData] = useState<AllResult | null>(null);
  const [viewMode, setViewMode] = useState<"datewise" | "summary">("datewise");
  const [onlyNotPosted, setOnlyNotPosted] = useState(true);
  const [downloading, setDownloading] = useState<"" | "pdf" | "xlsx" | "docx">("");
  const [loading, setLoading] = useState(false);

  // For an HOD a level with one option is not a choice: Department is asked only
  // when there are sub-departments.
  // An HOD starts on "All" - every department they look after, the same people the HOD dashboard counts.
  const departmentId = selectedDepartmentId || (hodScoped ? ALL : "");
  const myDepartments = useMyDepartments();
  const hodOwnDepartments = hodScoped ? myDepartments.filter(Boolean) : null;

  useEffect(() => {
    fetchDepartments()
      .then((r) => r.json() as Promise<{ departments: Department[] }>)
      .then((d) => {
        const active = (d.departments ?? []).filter((dep) => dep.isActive);
        // An HOD sees their own department(s) plus the sub-departments beneath them.
        const ownIds = hodOwnDepartments ? new Set(active.filter((dep) => hodOwnDepartments.includes(dep.name)).map((dep) => dep.id)) : null;
        const scoped = ownIds ? active.filter((dep) => ownIds.has(dep.id) || (!!dep.parentDepartmentId && ownIds.has(dep.parentDepartmentId))) : active;
        setDepartments(scoped.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load departments" }));
    // hodOwnDepartments is derived fresh from the user every render - depend
    // on the user identity fields it's built from instead, so this doesn't
    // re-fetch on every render (same convention as FacultyAttendanceCompletionView).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myDepartments.join(",")]);

  useEffect(() => {
    fetch("/api/college/faculty-attendance-completion?classes=true")
      .then(async (r) => {
        const d = (await r.json()) as { classes?: ClassRow[] };
        if (!r.ok) throw new Error();
        setClasses(d.classes ?? []);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load courses and sections" }));
  }, []);

  const showDepartment = !hodScoped || departments.length !== 1;
  const allDepartments = departmentId === ALL;
  const selectedDepartment = departments.find((d) => d.id === departmentId) ?? null;
  const chosen = {
    department: selectedDepartment?.name,
    course: course === ALL ? undefined : course,
    year: year === ALL ? undefined : Number(year),
    sectionId: sectionId === ALL ? undefined : sectionId,
  };
  const options = classOptions(classes, chosen);
  const chosenSection = options.sections.find((s) => s.id === chosen.sectionId);
  // Two sections can share a name (other year, other department) - say which.
  const sectionLabel = (s: ClassRow) =>
    [s.name, year === ALL && s.year ? `${romanYear(s.year)} Year` : "", options.sections.filter((o) => o.name === s.name && o.year === s.year).length > 1 ? s.department : ""]
      .filter(Boolean)
      .join(" · ");
  const canLoad = allDepartments || !!selectedDepartment;

  async function load(mode: "daily" | "period") {
    if (!canLoad) {
      toast({ variant: "destructive", title: "Select a department" });
      return;
    }
    setLoading(true);
    try {
      const p = new URLSearchParams({ all: "true" });
      if (chosen.department) p.set("department", chosen.department);
      if (chosen.course) p.set("course", chosen.course);
      if (chosen.year) p.set("studyYear", String(chosen.year));
      if (chosen.sectionId) p.set("sectionId", chosen.sectionId);
      if (mode === "daily") {
        if (!date) throw new Error("Pick date");
        p.set("date", date);
      } else {
        if (!from || !to) throw new Error("Pick from and to");
        p.set("from", from); p.set("to", to);
      }
      const res = await fetch(`/api/college/faculty-attendance-completion?${p.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed");
      setData(json);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Failed" });
    } finally {
      setLoading(false);
    }
  }

  // An HOD lands on today's report for all their departments straight away (no Load press needed).
  const [autoLoaded, setAutoLoaded] = useState(false);
  useEffect(() => {
    if (!hodScoped || autoLoaded || !allDepartments) return;
    void (async () => { setAutoLoaded(true); await load("daily"); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hodScoped, autoLoaded, allDepartments]);

  // The report on screen as a plain table, so the downloads match it exactly
  // (including the "only not posted" tick for the all-faculty view).
  function currentTable(): TableExport | null {
    if (data == null) return null;
    const rows = onlyNotPosted ? data.rows.filter((r) => r.notMarked > 0) : data.rows;
    const activeDates = data.dates.filter((dt) => data.dates.length === 1 || data.rows.some((r) => (r.byDate?.[dt]?.periods ?? 0) > 0));
    const range = data.dates.length === 1 ? dmy(data.dates[0]) : `${dmy(data.dates[0])} to ${dmy(data.dates[data.dates.length - 1])}`;
    const scope = [
      chosen.department ?? "All departments",
      chosen.course ?? "All courses",
      chosen.year ? `${romanYear(chosen.year)} Year` : "All years",
      chosenSection ? `Section ${chosenSection.name}` : "All sections",
    ].join(" - ");
    if (viewMode === "datewise" && activeDates.length > 0 && rows.some((r) => !!r.byDate)) {
      return {
        title: "Faculty not posted (Date-wise)",
        subtitle: `${scope} - ${range}${onlyNotPosted ? " - only faculty with not-posted periods" : ""}`,
        headers: ["Faculty", "Department", "Not posted", ...activeDates.map(shortDM)],
        rows: rows.map((r) => [
          nameFor("attendanceLeave", { facultyId: r.facultyId }, r.name),
          r.department || "-",
          r.notMarked,
          ...activeDates.map((dt) => {
            const c = r.byDate?.[dt];
            if (!c || c.periods === 0) return "-";
            if (c.notMarked > 0) return `✗ (${c.notMarked})`;
            if (c.pending > 0) return c.periods - c.pending > 0 ? "✓" : "...";
            return "✓";
          }),
        ]),
      };
    }
    return {
      title: "Faculty not posted", subtitle: `${scope} - ${range}${onlyNotPosted ? " - only faculty with not-posted periods" : ""}`,
      headers: ["Faculty", "Department", "Periods", "On time", "Late", "Not posted", "Pending"],
      rows: rows.map((r) => [nameFor("attendanceLeave", { facultyId: r.facultyId }, r.name), r.department || "-", r.totalPeriods, r.onTime, r.late, r.notMarked, r.pending]),
    };
  }

  async function download(kind: "pdf" | "xlsx" | "docx") {
    const table = currentTable();
    if (!table) return;
    setDownloading(kind);
    try {
      const base = `not-posted-${Date.now()}`;
      if (kind === "pdf") await downloadTablePdf(table, base);
      else if (kind === "docx") await downloadTableDocx(table, base, { leftCols: [0, 1] });
      else await downloadTableXlsx(table, base);
    } catch {
      toast({ variant: "destructive", title: "Download failed" });
    } finally {
      setDownloading("");
    }
  }

  const downloadButtons = data != null ? (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={() => void download("xlsx")} disabled={downloading !== ""}>
        {downloading === "xlsx" ? "Exporting…" : "Download Excel"}
      </Button>
      <Button variant="outline" size="sm" onClick={() => void download("docx")} disabled={downloading !== ""}>
        {downloading === "docx" ? "Generating…" : "Download Document"}
      </Button>
      <Button variant="outline" size="sm" onClick={() => void download("pdf")} disabled={downloading !== ""}>
        {downloading === "pdf" ? "Generating…" : "Download PDF"}
      </Button>
    </div>
  ) : null;

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />

      <Card>
        <CardHeader><CardTitle>Faculty Not Posted — Query</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {showDepartment && <div>
              <Label htmlFor="faculty-notposted-department">Department</Label>
              <Select value={selectedDepartmentId} onValueChange={(v) => { setSelectedDepartmentId(v); setCourse(ALL); setYear(ALL); setSectionId(ALL); setData(null); }}>
                <SelectTrigger id="faculty-notposted-department">
                  <SelectValue placeholder="Select department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>}
            {!!departmentId && (
              <>
                <div>
                  <Label htmlFor="faculty-notposted-course">Course</Label>
                  <Select value={course} onValueChange={(v) => { setCourse(v); setYear(ALL); setSectionId(ALL); setData(null); }}>
                    <SelectTrigger id="faculty-notposted-course"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All</SelectItem>
                      {options.courses.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="faculty-notposted-year">Year</Label>
                  <Select value={year} onValueChange={(v) => { setYear(v); setSectionId(ALL); setData(null); }}>
                    <SelectTrigger id="faculty-notposted-year"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All</SelectItem>
                      {options.years.map((y) => <SelectItem key={y} value={String(y)}>{romanYear(y)} Year</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="faculty-notposted-section">Section</Label>
                  <Select value={sectionId} onValueChange={(v) => { setSectionId(v); setData(null); }}>
                    <SelectTrigger id="faculty-notposted-section"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All</SelectItem>
                      {options.sections.map((s) => <SelectItem key={s.id} value={s.id}>{sectionLabel(s)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="faculty-notposted-date">Daily date</Label>
              <Input
                id="faculty-notposted-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button onClick={() => void load("daily")} disabled={loading || !canLoad}>Load</Button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label htmlFor="faculty-notposted-from">From</Label>
              <Input id="faculty-notposted-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="faculty-notposted-to">To</Label>
              <Input id="faculty-notposted-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button onClick={() => void load("period")} disabled={loading || !canLoad}>Load</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {!departmentId && <EmptyState title="Select a department to get started" />}

      {data != null && (() => {
        const d = data;
        const rows = onlyNotPosted ? d.rows.filter((r) => r.notMarked > 0) : d.rows;
        const activeDates = d.dates.filter((dt) => d.dates.length === 1 || d.rows.some((r) => (r.byDate?.[dt]?.periods ?? 0) > 0));
        const hasDateWise = activeDates.length > 0 && d.rows.some((r) => !!r.byDate);
        const showDateWise = viewMode === "datewise" && hasDateWise;
        const range = d.dates.length === 1 ? dmy(d.dates[0]) : `${dmy(d.dates[0])} to ${dmy(d.dates[d.dates.length - 1])}`;
        return (
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <span>All faculty — {range}</span>
                {hasDateWise && (
                  <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setViewMode("datewise")}
                      className={`rounded-md px-2.5 py-1 transition-colors ${viewMode === "datewise" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Date-Wise (✓ / ✗)
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("summary")}
                      className={`rounded-md px-2.5 py-1 transition-colors ${viewMode === "summary" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Summary
                    </button>
                  </div>
                )}
                <label className="flex cursor-pointer items-center gap-2 text-sm font-normal">
                  <Checkbox checked={onlyNotPosted} onCheckedChange={(v) => setOnlyNotPosted(v === true)} />
                  Only faculty with not-posted periods
                </label>
                {downloadButtons}
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-auto">
              {showDateWise ? (
                <div className="space-y-2">
                  {rows.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      {onlyNotPosted ? "No faculty have not-posted periods." : "No faculty found."}
                    </p>
                  ) : (
                    <div className="flex w-full max-w-full items-start rounded-lg border bg-card">
                      <table className="shrink-0 border-separate border-spacing-0 text-xs">
                        <thead>
                          <tr>
                            <th className="h-12 border-b border-r bg-muted/50 px-3 text-left font-semibold whitespace-nowrap">Faculty</th>
                            <th className="h-12 border-b border-r bg-muted/50 px-3 text-left font-semibold whitespace-nowrap hidden sm:table-cell">Department</th>
                            <th className="h-12 border-b border-r bg-muted/50 px-2.5 text-center font-semibold whitespace-nowrap">Not posted</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.facultyId}>
                              <td className="h-10 max-w-[13rem] truncate border-b border-r px-3 font-medium whitespace-nowrap" title={nameFor("attendanceLeave", { facultyId: r.facultyId }, r.name)}>
                                {nameFor("attendanceLeave", { facultyId: r.facultyId }, r.name)}
                              </td>
                              <td className="h-10 max-w-[11rem] truncate border-b border-r px-3 text-muted-foreground whitespace-nowrap hidden sm:table-cell" title={r.department || "-"}>
                                {r.department || "—"}
                              </td>
                              <td className="h-10 border-b border-r px-2.5 text-center font-semibold tabular-nums">
                                <span className={r.notMarked > 0 ? "text-red-600" : "text-emerald-600"}>{r.notMarked}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="min-w-0 flex-1 overflow-x-auto">
                        <table className="border-separate border-spacing-0 text-xs">
                          <thead>
                            <tr>
                              {activeDates.map((dt) => {
                                const wk = new Date(`${dt}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
                                return (
                                  <th key={dt} className="h-12 min-w-[4rem] border-b border-r bg-muted/50 px-1.5 text-center font-medium leading-tight whitespace-nowrap">
                                    <span className="block font-semibold text-foreground">{shortDM(dt)}</span>
                                    <span className="block text-[10px] text-muted-foreground">{wk}</span>
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.facultyId}>
                                {activeDates.map((dt) => {
                                  const c = r.byDate?.[dt];
                                  if (!c || c.periods === 0) {
                                    return (
                                      <td key={dt} className="h-10 min-w-[4rem] border-b border-r px-1.5 text-center text-muted-foreground/40" title="No classes">
                                        –
                                      </td>
                                    );
                                  }
                                  const markedSoFar = c.periods - c.notMarked - c.pending;
                                  return (
                                    <td
                                      key={dt}
                                      className="h-10 min-w-[4rem] border-b border-r px-1.5 text-center tabular-nums"
                                      title={
                                        c.notMarked > 0
                                          ? `${shortDM(dt)}: ${c.notMarked} of ${c.periods} periods not marked`
                                          : c.pending > 0
                                            ? `${shortDM(dt)}: ${markedSoFar}/${c.periods} marked (${c.pending} running/upcoming)`
                                            : `${shortDM(dt)}: All ${c.periods} periods marked`
                                      }
                                    >
                                      {c.notMarked > 0 ? (
                                        <span className="inline-flex flex-col items-center leading-none">
                                          <X className="h-4 w-4 text-red-600 stroke-[2.75]" aria-label="Not Marked" />
                                          {c.periods > 1 && (
                                            <span className="mt-0.5 text-[9px] font-semibold text-red-600">
                                              {c.notMarked}/{c.periods}
                                            </span>
                                          )}
                                        </span>
                                      ) : c.pending > 0 && markedSoFar === 0 ? (
                                        <span className="text-xs font-semibold text-blue-600">•••</span>
                                      ) : (
                                        <Check className="mx-auto h-4 w-4 text-emerald-600 stroke-[2.75]" aria-label="Marked" />
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5 text-emerald-600 stroke-[2.75]" /> Marked</span>
                    <span className="inline-flex items-center gap-1"><X className="h-3.5 w-3.5 text-red-600 stroke-[2.75]" /> Not Marked</span>
                    <span><b>–</b> No classes</span>
                  </p>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-3 py-2">Faculty</th>
                      <th className="px-3 py-2">Department</th>
                      <th className="px-3 py-2 text-center">Periods</th>
                      <th className="px-3 py-2 text-center">On time</th>
                      <th className="px-3 py-2 text-center">Late</th>
                      <th className="px-3 py-2 text-center">Not posted</th>
                      <th className="px-3 py-2 text-center">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {rows.map((r) => (
                      <tr key={r.facultyId}>
                        <td className="px-3 py-2 font-medium">{nameFor("attendanceLeave", { facultyId: r.facultyId }, r.name)}</td>
                        <td className="px-3 py-2">{r.department || "—"}</td>
                        <td className="px-3 py-2 text-center">{r.totalPeriods}</td>
                        <td className="px-3 py-2 text-center">{r.onTime}</td>
                        <td className="px-3 py-2 text-center">{r.late}</td>
                        <td className="px-3 py-2 text-center font-semibold">{r.notMarked}</td>
                        <td className="px-3 py-2 text-center">{r.pending}</td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr><td className="px-3 py-4 text-center text-muted-foreground" colSpan={7}>{onlyNotPosted ? "No faculty have not-posted periods." : "No faculty found."}</td></tr>
                    )}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        );
      })()}
    </div>
  );
}
