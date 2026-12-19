"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { cn, dmy } from "@/lib/utils";
import {
  buildDayRegisterWorkbook, dayRegisterPrintHtml, downloadDayRegisterDocx, fileSafe, logoSrcOf, printHtml, saveWorkbook,
  type DayRegisterExport, type ExportCollege, type ExportMeta,
} from "@/lib/studentAttendance/sectionReportExport";

// The class in-charge's one-day register: pick a date, see how many were present / absent, and every student's
// mark in every period that day (P / A / OD). Only periods whose attendance was submitted are shown.

type Mark = "P" | "A" | "OD";
interface DayPeriod { n: number; subjectName: string; subjectCode: string; facultyName: string }
interface DayStudent { id: string; rollNumber: string; name: string; marks: Record<string, Mark | null>; absentPeriods: number }
interface DayRegister {
  section: { id: string; name: string; year: number; department: string };
  date: string;
  periods: DayPeriod[];
  students: DayStudent[];
  totals: { total: number; present: number; absent: number; onDuty: number; fullyAbsent: number };
}
interface SectionOption { id?: string; name: string; year: number; department: string; courseName?: string }

const MARK_STYLE: Record<Mark, string> = {
  P: "text-emerald-600",
  A: "text-red-600",
  OD: "text-blue-600",
};

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const shiftDay = (iso: string, by: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const niceDate = (iso: string) => dmy(iso);
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

export function ClassDayRegister() {
  const [sections, setSections] = useState<SectionOption[] | null>(null);
  const [sectionId, setSectionId] = useState("");
  const [date, setDate] = useState(istToday());
  const [data, setData] = useState<DayRegister | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [absentOnly, setAbsentOnly] = useState(false);
  const today = istToday();
  const { user } = useAuth();
  const [exporting, setExporting] = useState(false);

  // Excel, Document (.docx) or Print / PDF of the day on screen (the absentees-only filter applies to it too).
  async function exportDay(kind: "xlsx" | "docx" | "print") {
    if (!data || data.periods.length === 0) return;
    setExporting(true);
    try {
      const info = (await fetch("/api/college/info").then((r) => (r.ok ? r.json() : {})).catch(() => ({}))) as { name?: string; address?: string; phone?: string; logoUrl?: string };
      const college: ExportCollege = { name: info.name ?? "", address: info.address ?? "", phone: info.phone ?? "", logoUrl: info.logoUrl ?? "" };
      const sec = sections?.find((x) => x.id === sectionId);
      const sectionName = sec ? `Year ${sec.year} ${sec.name}` : data.section.name;
      const meta: ExportMeta = {
        college,
        course: sec?.courseName ?? "",
        department: data.section.department,
        semester: "",
        period: `Day ${niceDate(data.date)}`,
        filters: absentOnly ? ["Absentees only"] : [],
        generatedBy: user?.name ?? "",
        generatedAt: new Date(),
        threshold: 75,
      };
      const day: DayRegisterExport = {
        sectionName,
        date: data.date,
        periods: data.periods.map((p) => ({ n: p.n, label: p.subjectCode, subjectName: p.subjectName, facultyName: p.facultyName })),
        students: rows.map((s) => ({ rollNumber: s.rollNumber, name: s.name, marks: s.marks })),
        totals: data.totals,
      };
      const base = fileSafe(`Day_Register_${data.section.department}_Y${data.section.year}_${data.section.name}_${data.date}`);
      if (kind === "xlsx") await saveWorkbook((X) => buildDayRegisterWorkbook(X, meta, day), `${base}.xlsx`);
      else if (kind === "docx") await downloadDayRegisterDocx(meta, day, `${base}.docx`);
      else if (!printHtml(dayRegisterPrintHtml(meta, day, logoSrcOf(college)))) {
        toast({ variant: "destructive", title: "Unable to open the print window. Allow pop-ups for this site and try again." });
      }
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? `Unable to export: ${e.message}` : "Unable to export the register." });
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/sections?inchargeOnly=1");
        const json = (await res.json()) as { sections?: SectionOption[] };
        const list = (json.sections ?? []).filter((s) => !!s.id);
        setSections(list);
        if (list[0]?.id) setSectionId(list[0].id);
      } catch {
        setSections([]);
      }
    })();
  }, []);

  const load = useCallback(async (sid: string, d: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/college/section-day-register?sectionId=${encodeURIComponent(sid)}&date=${d}`);
      const json = (await res.json()) as DayRegister & { error?: string };
      if (!res.ok) throw new Error(json.error || "Unable to load the register");
      setData(json);
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : "Unable to load the register");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sectionId && /^\d{4}-\d{2}-\d{2}$/.test(date)) void load(sectionId, date);
  }, [sectionId, date, load]);

  const rows = !data ? [] : absentOnly ? data.students.filter((s) => s.absentPeriods > 0) : data.students;

  if (sections === null) return <div className="h-40 animate-pulse rounded-lg border bg-muted/30" />;
  if (sections.length === 0) {
    return <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">You are not the class in-charge of any section.</CardContent></Card>;
  }

  const cur = sections.find((s) => s.id === sectionId);
  const heading = cur ? `${cur.courseName ? `${cur.courseName} – ` : ""}${cur.department} · Year ${ROMAN[cur.year] ?? cur.year} · Section ${cur.name}` : "";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Class Attendance</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{heading ? `Class: ${heading}` : "Pick a class"}</p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
        {sections.length > 1 && (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Class
            <select
              className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>{s.department} · Year {s.year} · {s.name}</option>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Select date
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Previous day" onClick={() => setDate(shiftDay(date, -1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Input type="date" aria-label="Date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-9 w-auto" />
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Next day" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={absentOnly} onChange={(e) => setAbsentOnly(e.target.checked)} />
          Show absentees only
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" className="h-9 sm:ml-auto" disabled={exporting || !data || data.periods.length === 0}>
              {exporting ? "Preparing…" : "Export"}<ChevronDown className="ml-1.5 h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void exportDay("xlsx")}><FileSpreadsheet className="mr-2 h-4 w-4" />Excel</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportDay("docx")}><FileText className="mr-2 h-4 w-4" />Document (.docx)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportDay("print")}><Printer className="mr-2 h-4 w-4" />PDF (print)</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="text-sm text-muted-foreground">Date: {niceDate(date)}</p>

      {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && !data && <div className="h-40 animate-pulse rounded-lg border bg-muted/30" />}

      {data && (
        <div className={cn("space-y-4", loading && "opacity-60")}>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Tile label="Present" value={data.totals.present} tone="text-emerald-600" hint="no period missed" />
            <Tile label="Absent" value={data.totals.absent} tone="text-red-600" hint={data.totals.fullyAbsent ? `${data.totals.fullyAbsent} all day` : "missed a period"} />
            <Tile label="Total students" value={data.totals.total} tone="text-foreground" hint="with a period marked" />
          </div>

          {data.periods.length === 0 ? (
            <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No attendance has been posted for this class on {niceDate(date)}.</CardContent></Card>
          ) : (
            <Card>
              <CardContent className="space-y-3 p-3 sm:p-4">
                <h2 className="text-base font-semibold">Period-wise attendance</h2>
                {rows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">No absentees on this day.</p>
                ) : (
                  <div className="flex w-full max-w-full items-start">
                    {/* Names are a pane of their own (not a sticky column) so period cells never draw under them while swiping. */}
                    <table className="shrink-0 border-separate border-spacing-0 text-sm">
                      <thead>
                        <tr><th className="h-10 border-b pr-3 text-left font-semibold">Student</th></tr>
                      </thead>
                      <tbody>
                        {rows.map((s) => (
                          <tr key={s.id}>
                            <th scope="row" className="h-10 whitespace-nowrap border-b pr-3 text-left font-normal">
                              <span className="font-medium">{s.rollNumber || "-"}</span>
                              <span className="ml-2 hidden text-muted-foreground sm:inline">{s.name}</span>
                              <span className="block max-w-[9rem] truncate text-[11px] text-muted-foreground sm:hidden">{s.name}</span>
                            </th>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="min-w-0 flex-1 overflow-x-auto">
                      <table className="w-full border-separate border-spacing-0 text-sm">
                        <thead>
                          <tr>
                            {data.periods.map((p) => (
                              <th key={p.n} className="h-10 min-w-12 border-b px-2 text-center font-semibold" title={[p.subjectName, p.facultyName].filter(Boolean).join(" · ")}>
                                <span className="block leading-tight">P{p.n}</span>
                                {p.subjectCode && <span className="block max-w-[4.5rem] truncate text-[10px] font-normal text-muted-foreground">{p.subjectCode}</span>}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((s) => (
                            <tr key={s.id}>
                              {data.periods.map((p) => {
                                const m = s.marks[String(p.n)];
                                return (
                                  <td key={p.n} className={cn("h-10 border-b px-2 text-center font-semibold", m ? MARK_STYLE[m] : "text-muted-foreground/50")}>
                                    {m ?? "–"}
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

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span><b className="text-emerald-600">P</b> Present</span>
                  <span><b className="text-red-600">A</b> Absent</span>
                  <span><b className="text-blue-600">OD</b> On duty / permission</span>
                  <span><b>–</b> not on that period&apos;s list</span>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, tone, hint }: { label: string; value: number; tone: string; hint: string }) {
  return (
    <div className="rounded-xl border bg-card p-3 sm:p-4">
      <p className={cn("text-3xl font-bold tabular-nums sm:text-4xl", tone)}>{value}</p>
      <p className="mt-1 text-sm font-medium text-foreground">{label}</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}
