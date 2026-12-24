"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, FileDown, FileSpreadsheet, History, Loader2, Printer, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PastSemesterTimetables } from "@/components/semester/PastSemesterTimetables";
import { IndividualTimetableView } from "@/components/timetable/IndividualTimetableView";
import { WeekNavigator } from "@/components/timetable/WeekNavigator";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { displayNameFor, readDisplayNameSettings } from "@/lib/faculty/displayNameSettings";
import { arrangeByDepartmentOrder } from "@/lib/faculty/listOrder";
import { currentWeekDates, formatDMY } from "@/lib/utils";
import { isoDateKey } from "@/lib/leave/dayCounter";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { renderHtmlToPdf, renderHtmlToPdfBlob, renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildFacultyTimetablePdfHtml, type FacultyTimetablePdfOptions } from "@/lib/timetable/facultyTimetablePdf";
import { filterFacultyTimetableSlots } from "@/lib/timetable/facultyTimetableSlots";
import { fetchUpcomingSheetData, fetchUpcomingSheetHtmls, semesterSheetKeys, type UpcomingSheetData } from "@/lib/timetable/upcomingSheets";
import { IncludeUpcomingDialog } from "@/components/timetable/IncludeUpcomingDialog";
import type { Course, CourseYearTiming, DayOfWeek, Department, FacultyMember, PeriodTiming, TeachingAssignment, TimetableSlot } from "@/types";
import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import { afterTimingFor, facultyGridPeriods, fetchAfterCollegeByYear } from "@/lib/timetable/afterCollegeClient";

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

// How many faculty members' timetables are fetched at once when downloading many.
const FETCH_AT_ONCE = 4;

type FacultyRow = Record<string, unknown> & FacultyMember;

/** What every faculty member's sheet needs and that does not depend on the person - read once per download. */
interface SharedData { courses: Course[]; departments: Department[]; allTimings: CourseYearTiming[] }

const safeFileName = (f: FacultyRow) => facultyDisplayName(f).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Faculty";

/** Runs `fn` over `items`, at most `size` at a time; results keep the order of `items`. */
async function mapPool<T, R>(items: T[], size: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

// "Individual timetable": a list of faculty; clicking a name builds that person's own timetable
// sheet - the same PDF the faculty member downloads from their Teaching Load page - for the current
// week and downloads it at once. "Download all" does the same for everyone currently listed (after
// the search / filters), as one combined PDF or a ZIP of separate PDFs.
// `filters` (Principal / Vice Principal, whose list is the whole college) adds Department and
// Designation pickers; the HOD's list is already one department, so it keeps just the search box.
export function IndividualTimetablePanel({ scopeLabel = "in your department", filters = false }: { scopeLabel?: string; filters?: boolean } = {}) {
  const { collegeInfo } = useCollegeInfo();
  const [faculty, setFaculty] = useState<FacultyRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [pastOf, setPastOf] = useState<FacultyRow | null>(null);
  const [viewOf, setViewOf] = useState<FacultyRow | null>(null);
  const [viewWeekStart, setViewWeekStart] = useState<Date>(() => currentWeekDates()[0]);
  const [viewState, setViewState] = useState<{
    loading: boolean;
    error: string | null;
    currentData: FacultyTimetablePdfOptions | null;
    upcomingData: UpcomingSheetData[];
  }>({ loading: false, error: null, currentData: null, upcomingData: [] });
  const sharedRef = useRef<Promise<SharedData> | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{ kind: "pdf" | "zip"; step: string; done: number; total: number } | null>(null);
  // The download waiting for the "include upcoming timetable?" answer.
  const [ask, setAsk] = useState<{ kind: "single"; f: FacultyRow } | { kind: "pdf" | "zip" } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/faculty?availableOnly=true");
        const d = await res.json() as { faculty?: FacultyRow[]; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load faculty");
        setFaculty(d.faculty ?? []);
      } catch (err) {
        toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load faculty" });
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const active = useMemo(() => faculty.filter((f) => f.status !== "RESIGNED" && f.status !== "RETIRED"), [faculty]);
  const departmentOptions = useMemo(() => [...new Set(active.map((f) => String(f.department ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [active]);
  const designationOptions = useMemo(() => [...new Set(active.map((f) => String(f.designation ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [active]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byName = active
      .filter((f) => !filters || !department || String(f.department ?? "").trim() === department)
      .filter((f) => !filters || !designation || String(f.designation ?? "").trim() === designation)
      .filter((f) => !q || `${facultyDisplayName(f)} ${f.employeeId ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => facultyDisplayName(a).localeCompare(facultyDisplayName(b)));
    // By name, except that a department the HOD / Principal arranged (Arrange Order on Staff Profiles) shows in that order.
    return arrangeByDepartmentOrder(byName, (f) => ({ department: f.department, rank: (f as { orderRank?: unknown }).orderRank }));
  }, [active, query, filters, department, designation]);

  async function loadShared(): Promise<SharedData> {
    const [coursesRes, deptsRes, allTimingsRes] = await Promise.all([
      fetch("/api/college/courses"),
      fetchDepartments(),
      fetch("/api/college/course-year-timings"),
    ]);
    return {
      courses: coursesRes.ok ? ((await coursesRes.json()) as { courses?: Course[] }).courses ?? [] : [],
      departments: deptsRes.ok ? ((await deptsRes.json()) as { departments?: Department[] }).departments ?? [] : [],
      allTimings: allTimingsRes.ok ? ((await allTimingsRes.json()) as { timings?: CourseYearTiming[] }).timings ?? [] : [],
    };
  }

  function getShared(): Promise<SharedData> {
    if (!sharedRef.current) {
      sharedRef.current = loadShared().catch((err) => {
        sharedRef.current = null;
        throw err;
      });
    }
    return sharedRef.current;
  }

  useEffect(() => {
    if (!viewOf) return;
    let cancelled = false;
    void (async () => {
      setViewState({ loading: true, error: null, currentData: null, upcomingData: [] });
      try {
        const shared = await getShared();
        const [currentData, upcomingAll] = await Promise.all([
          buildSheetOptions(viewOf, shared, viewWeekStart, { includeSubstitutes: true }),
          fetchUpcomingSheetData({
            facultyId: viewOf.id as string,
            name: displayNameFor(viewOf, readDisplayNameSettings({ surfaces: collegeInfo?.displayNameSurfaces }), "individualTimetable", facultyDisplayName(viewOf)),
            department: viewOf.department as string | undefined,
            courses: shared.courses,
            departments: shared.departments,
            college: collegeInfo ?? undefined,
          }),
        ]);
        // A semester the week's sheet already shows is not "upcoming" as well.
        const shown = semesterSheetKeys(currentData?.slots ?? []);
        const upcomingData = upcomingAll.filter((u) => !shown.has(u.key));
        if (!cancelled) {
          setViewState({ loading: false, error: null, currentData, upcomingData });
        }
      } catch (err) {
        if (!cancelled) {
          setViewState({
            loading: false,
            error: err instanceof Error ? err.message : "Unable to load this faculty's timetable",
            currentData: null,
            upcomingData: [],
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewOf, viewWeekStart, collegeInfo]);

  function openView(f: FacultyRow) {
    setViewWeekStart(currentWeekDates()[0]);
    setViewOf(f);
  }

  function printSheet(html: string) {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: "Popup blocked", description: "Allow popups to print", variant: "destructive" });
      return;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 400);
  }

  /** One faculty member's timetable data for `weekStart`'s week, or null when they have no classes that week. */
  async function buildSheetOptions(
    f: FacultyRow,
    shared: SharedData,
    weekStart: Date,
    opts: { includeSubstitutes?: boolean } = {},
  ): Promise<FacultyTimetablePdfOptions | null> {
    const id = f.id as string;
    const weekDates = currentWeekDates(weekStart);
    const { courses, departments, allTimings } = shared;
    const assignRes = await fetch(`/api/college/teaching-assignments?facultyId=${encodeURIComponent(id)}&week=${isoDateKey(weekStart)}`, { cache: "no-store" });
    if (!assignRes.ok) throw new Error("Unable to load this faculty's timetable");
    const json = await assignRes.json() as { assignments?: TeachingAssignment[]; timetableSlots?: TimetableSlot[] };
    const assignments = json.assignments ?? [];
    const slots = json.timetableSlots ?? [];

    // Timings are asked for by course id so a shared first year's timing reaches managed-branch sections.
    const courseIds = Array.from(new Set([...assignments.map((a) => a.courseId), ...slots.map((s) => s.courseId)].filter(Boolean))).slice(0, 30);
    const timingsById = new Map(allTimings.map((t) => [`${t.courseId}_${t.year}`, t]));
    if (courseIds.length) {
      const tr = await fetch(`/api/college/course-year-timings?courseId=${courseIds.join(",")}`);
      if (tr.ok) for (const t of ((await tr.json()) as { timings?: CourseYearTiming[] }).timings ?? []) timingsById.set(`${t.courseId}_${t.year}`, t);
    }
    const timings = Array.from(timingsById.values());

    const shown = filterFacultyTimetableSlots(slots, opts);
    if (shown.length === 0) return null;

    const collegePeriods = allTimings.reduce((m, t) => Math.max(m, t.periods?.length || t.numberOfPeriods || 0), 0);
    const timingPeriods = timings.reduce((m, t) => Math.max(m, t.periods?.length || t.numberOfPeriods || 0), 0);
    const maxPeriod = shown.reduce((m, s) => (isAfterCollegePeriod(s.periodNumber) ? m : Math.max(m, s.periodNumber)), Math.max(timingPeriods, collegePeriods));
    const periods = facultyGridPeriods(maxPeriod, shown);
    const afterByYear = shown.some((s) => isAfterCollegePeriod(s.periodNumber)) ? await fetchAfterCollegeByYear() : {};

    const periodsByCourseYear = new Map<string, PeriodTiming[]>(
      timings.map((t) => [`${t.courseId}_${t.year}`, t.periods && t.periods.length > 0 ? t.periods : defaultPeriodTimings(t)]),
    );
    const breakAfter = (slot: TimetableSlot) => {
      const t = timings.find((x) => x.courseId === slot.courseId && x.year === slot.year);
      const set = new Set<number>();
      if (t?.lunchBreak?.afterPeriod != null) set.add(t.lunchBreak.afterPeriod);
      for (const b of t?.shortBreaks ?? []) set.add(b.afterPeriod);
      return set;
    };
    const semesterNums = Array.from(new Set(shown.map((s) => s.semester).filter((n): n is number => n != null))).sort((a, b) => a - b);

    return {
      // Settings > Website Display Name: shows the Display Name when the college ticked "Individual faculty timetable".
      facultyName: displayNameFor(f, readDisplayNameSettings({ surfaces: collegeInfo?.displayNameSurfaces }), "individualTimetable", facultyDisplayName(f)),
      departmentName: f.department as string | undefined,
      semesterLabel: semesterNums.length > 0 ? semesterNums.join(", ") : "—",
      weekStart,
      weekEnd: weekDates[weekDates.length - 1],
      days: DAYS,
      periods,
      slots: shown,
      assignmentById: new Map(assignments.map((a) => [a.id, a])),
      periodTimeFor: (courseId, year, period) => (isAfterCollegePeriod(period) ? afterTimingFor(afterByYear, year, period) : courseId && year ? periodsByCourseYear.get(`${courseId}_${year}`)?.find((p) => p.period === period) : undefined),
      breakAfter,
      courseCodeById: new Map(courses.map((c) => [c.id, c.code || c.name])),
      departments,
      formatDMY,
      college: collegeInfo ?? undefined,
    };
  }

  /** The person's sheets: this week's timetable (null when no classes) and, when asked, one per upcoming semester. */
  async function sheetsFor(f: FacultyRow, shared: SharedData, weekStart: Date, includeUpcoming: boolean, daily = false) {
    const opts = await buildSheetOptions(f, shared, weekStart, { includeSubstitutes: daily });
    const current = opts ? buildFacultyTimetablePdfHtml(opts) : null;
    const upcoming = includeUpcoming
      ? await fetchUpcomingSheetHtmls({
          facultyId: f.id as string,
          // A semester this week's sheet already shows is not printed again as "upcoming".
          skipSemesters: semesterSheetKeys(opts?.slots ?? []),
          name: displayNameFor(f, readDisplayNameSettings({ surfaces: collegeInfo?.displayNameSurfaces }), "individualTimetable", facultyDisplayName(f)),
          department: f.department as string | undefined,
          courses: shared.courses,
          departments: shared.departments,
          college: collegeInfo ?? undefined,
        })
      : [];
    return { current, upcoming };
  }

  async function download(f: FacultyRow, includeUpcoming: boolean, daily = false) {
    setBusyId(f.id as string);
    try {
      const { current, upcoming } = await sheetsFor(f, await loadShared(), currentWeekDates()[0], includeUpcoming, daily);
      const htmls = [...(current ? [current] : []), ...upcoming];
      if (htmls.length === 0) {
        toast({ title: "No classes this week", description: `${facultyDisplayName(f)} has no classes this week - no periods are placed, or class work has ended for their semesters.${includeUpcoming ? " No upcoming semester is placed either." : ""}` });
        return;
      }
      if (htmls.length === 1) await renderHtmlToPdf(htmls[0], `Timetable-${safeFileName(f)}.pdf`, { fitOnePage: true });
      else await renderMultiHtmlToPdf(htmls, `Timetable-${safeFileName(f)}.pdf`, { fitOnePage: true });
      toast({ title: "Timetable downloaded", description: `${facultyDisplayName(f)} - saved as PDF${upcoming.length ? ` (with ${upcoming.length} upcoming)` : ""}` });
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "Download failed", description: err instanceof Error ? err.message : "Unable to generate PDF" });
    } finally {
      setBusyId(null);
    }
  }

  // Everyone currently listed, one sheet each: a single combined PDF (one page per person) or a ZIP of separate PDFs.
  // A person with no classes this week gets no sheet (named in the summary); one whose data can't be read is named
  // too and never stops the others.
  async function downloadAll(kind: "pdf" | "zip", includeUpcoming: boolean, daily = false) {
    const list = rows;
    if (list.length === 0) return;
    setBulk({ kind, step: "Reading timetables", done: 0, total: list.length });
    try {
      const shared = await loadShared();
      const weekStart = currentWeekDates()[0];
      let read = 0;
      const sheets = await mapPool(list, FETCH_AT_ONCE, async (f): Promise<{ f: FacultyRow; htmls: string[]; failed: boolean }> => {
        let htmls: string[] = [];
        let failed = false;
        try {
          const { current, upcoming } = await sheetsFor(f, shared, weekStart, includeUpcoming, daily);
          htmls = [...(current ? [current] : []), ...upcoming];
        } catch (err) { console.error(err); failed = true; }
        read += 1;
        setBulk((b) => (b ? { ...b, done: read } : b));
        return { f, htmls, failed };
      });
      const ready = sheets.filter((s) => s.htmls.length > 0);
      const noClasses = sheets.filter((s) => !s.failed && s.htmls.length === 0).map((s) => facultyDisplayName(s.f));
      const failed = sheets.filter((s) => s.failed).map((s) => facultyDisplayName(s.f));
      if (ready.length === 0) {
        toast({
          variant: failed.length ? "destructive" : "default",
          title: failed.length ? "Download failed" : "No classes this week",
          description: failed.length ? `Unable to read the timetable of ${failed.length} faculty.` : "None of the listed faculty has classes this week.",
        });
        return;
      }

      const stamp = isoDateKey(new Date());
      const scope = (filters && department ? department : "College").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "College";
      if (kind === "pdf") {
        setBulk({ kind, step: "Building the PDF", done: 0, total: ready.length });
        await renderMultiHtmlToPdf(ready.flatMap((s) => s.htmls), `Faculty-Timetables-${scope}-${stamp}.pdf`, { fitOnePage: true });
      } else {
        const JSZip = (await import("jszip")).default;
        const zip = new JSZip();
        const used = new Set<string>();
        for (let i = 0; i < ready.length; i++) {
          setBulk({ kind, step: "Building the PDFs", done: i, total: ready.length });
          const { f, htmls } = ready[i];
          let name = `Timetable-${safeFileName(f)}`;
          if (used.has(name)) name = `${name}-${String(f.employeeId ?? f.id).replace(/[^A-Za-z0-9]+/g, "")}`;
          used.add(name);
          // One PDF per sheet: the current week first, then each upcoming semester as its own file.
          for (let k = 0; k < htmls.length; k++) {
            zip.file(`${k === 0 ? name : `${name}-${k + 1}`}.pdf`, await renderHtmlToPdfBlob(htmls[k], { fitOnePage: true }));
          }
        }
        const blob = await zip.generateAsync({ type: "blob" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `Faculty-Timetables-${scope}-${stamp}.zip`;
        link.click();
        URL.revokeObjectURL(url);
      }

      const notes = [
        noClasses.length ? `${noClasses.length} with no classes this week left out` : "",
        failed.length ? `${failed.length} could not be read` : "",
      ].filter(Boolean);
      toast({
        title: kind === "pdf" ? "Timetables downloaded" : "Timetables zipped",
        description: `${ready.length} faculty timetable${ready.length === 1 ? "" : "s"}${notes.length ? ` - ${notes.join("; ")}` : ""}.`,
      });
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "Download failed", description: err instanceof Error ? err.message : "Unable to generate the timetables" });
    } finally {
      setBulk(null);
    }
  }

  const working = busyId !== null || bulk !== null;
  const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus:border-primary focus:outline-none";

  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <div>
          <h2 className="text-base font-semibold">Individual timetable</h2>
          <p className="text-sm text-muted-foreground">All faculty {scopeLabel}. Click View to inspect a faculty member&apos;s timetable on screen, click a name to download it as a PDF, or open Past Semesters for earlier timetables.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search by name or employee ID" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {filters && (
            <>
              <div className="w-full space-y-1 sm:w-56">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="it-department">Department</label>
                <select id="it-department" className={selectClass} value={department} onChange={(e) => setDepartment(e.target.value)}>
                  <option value="">All departments</option>
                  {departmentOptions.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div className="w-full space-y-1 sm:w-56">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="it-designation">Designation</label>
                <select id="it-designation" className={selectClass} value={designation} onChange={(e) => setDesignation(e.target.value)}>
                  <option value="">All designations</option>
                  {designationOptions.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            </>
          )}
        </div>
        {!isLoading && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={working} onClick={() => setAsk({ kind: "pdf" })}>
              {bulk?.kind === "pdf" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              Download all ({rows.length}) - one PDF
            </Button>
            <Button variant="outline" disabled={working} onClick={() => setAsk({ kind: "zip" })}>
              {bulk?.kind === "zip" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-2 h-4 w-4" />}
              Download all ({rows.length}) - ZIP of PDFs
            </Button>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {bulk
                ? `${bulk.step}… ${bulk.done} of ${bulk.total}`
                : `${rows.length} of ${active.length} faculty listed${filters ? " - the download follows the search and filters" : ""}.`}
            </p>
          </div>
        )}
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading faculty…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No faculty found.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {rows.map((f) => {
              const busy = busyId === (f.id as string);
              return (
                <li key={f.id as string} className="flex items-center">
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => setAsk({ kind: "single", f })}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50 disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{facultyDisplayName(f)}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{[f.employeeId, f.designation, filters ? f.department : ""].filter(Boolean).join(" · ")}</span>
                    </span>
                    {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <FileDown className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  </button>
                  <button type="button" onClick={() => openView(f)} title="View timetable"
                    className="flex shrink-0 items-center gap-1 border-l px-3 py-3 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground">
                    <Eye className="h-3.5 w-3.5" />View
                  </button>
                  <button type="button" onClick={() => setPastOf(f)} title="Past Semesters"
                    className="flex shrink-0 items-center gap-1 border-l px-3 py-3 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground">
                    <History className="h-3.5 w-3.5" />Past Semesters
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      <IncludeUpcomingDialog
        open={!!ask}
        onCancel={() => setAsk(null)}
        chooseType
        onConfirm={(include, daily) => {
          const a = ask;
          setAsk(null);
          if (!a) return;
          if (a.kind === "single") void download(a.f, include, daily);
          else void downloadAll(a.kind, include, daily);
        }}
      />
      <Dialog open={!!viewOf} onOpenChange={(o) => !o && setViewOf(null)}>
        <DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{viewOf ? facultyDisplayName(viewOf) : ""}</DialogTitle>
            <DialogDescription>
              {viewOf
                ? [viewOf.employeeId, viewOf.designation, viewOf.department].filter(Boolean).join(" · ") || "Individual faculty timetable"
                : ""}
            </DialogDescription>
          </DialogHeader>
          {viewOf && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <WeekNavigator weekStart={viewWeekStart} onChange={setViewWeekStart} />
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={working || viewState.loading}
                    onClick={() => setAsk({ kind: "single", f: viewOf })}
                  >
                    {busyId === (viewOf.id as string) ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FileDown className="mr-1.5 h-3.5 w-3.5" />}
                    Download PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={viewState.loading || !viewState.currentData}
                    onClick={() => viewState.currentData && printSheet(buildFacultyTimetablePdfHtml({ ...viewState.currentData, slots: filterFacultyTimetableSlots(viewState.currentData.slots) }))}
                  >
                    <Printer className="mr-1.5 h-3.5 w-3.5" />
                    Print
                  </Button>
                </div>
              </div>

              {viewState.loading ? (
                <div className="flex items-center justify-center rounded-lg border py-12 text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading timetable…
                </div>
              ) : viewState.error ? (
                <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                  {viewState.error}
                </div>
              ) : (
                <>
                  {viewState.currentData ? (
                    <IndividualTimetableView {...viewState.currentData} />
                  ) : (
                    <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                      {facultyDisplayName(viewOf)} has no classes this week &mdash; no periods are placed, or class work has ended for their semesters.
                    </div>
                  )}
                  {viewState.upcomingData.length > 0 && (
                    <div className="space-y-3 pt-2">
                      <h3 className="text-sm font-semibold text-foreground">Upcoming semesters</h3>
                      {viewState.upcomingData.map((sheet) => (
                        <IndividualTimetableView key={sheet.key} {...sheet.pdfOptions} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!pastOf} onOpenChange={(o) => !o && setPastOf(null)}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{pastOf ? facultyDisplayName(pastOf) : ""}</DialogTitle>
            <DialogDescription>Earlier semesters&apos; timetables and teaching load - view only.</DialogDescription>
          </DialogHeader>
          {pastOf && <PastSemesterTimetables facultyId={pastOf.id as string} displayName={facultyDisplayName(pastOf)} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
