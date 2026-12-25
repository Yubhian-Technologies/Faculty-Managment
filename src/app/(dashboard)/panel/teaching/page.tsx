"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useEffect, useMemo, useState } from "react";
import { FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { LoadButton } from "@/components/shared/LoadButton";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { formatDMY, currentWeekDates } from "@/lib/utils";
import { isoDateKey } from "@/lib/leave/dayCounter";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { renderHtmlToPdf, renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { fetchUpcomingSheetHtmls, semesterSheetKeys } from "@/lib/timetable/upcomingSheets";
import { IncludeUpcomingDialog } from "@/components/timetable/IncludeUpcomingDialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { buildFacultyTimetablePdfHtml } from "@/lib/timetable/facultyTimetablePdf";
import { filterFacultyTimetableSlots } from "@/lib/timetable/facultyTimetableSlots";
import { downloadFacultyTimetableXlsx } from "@/lib/timetable/timetableExport";
import { WeekNavigator } from "@/components/timetable/WeekNavigator";
import { TimetableSheetPreview } from "@/components/timetable/TimetableSheetPreview";
import { UpcomingSemesterTimetables } from "@/components/semester/UpcomingSemesterTimetables";
import { PastSemesterTimetables } from "@/components/semester/PastSemesterTimetables";
import { electiveFacultyView, type ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";
import type { TeachingAssignment, TimetableSlot, DayOfWeek, CourseYearTiming, PeriodTiming, Course, Department } from "@/types";
import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import { afterTimingFor, facultyGridPeriods, fetchAfterCollegeByYear, type AfterCollegeByYear } from "@/lib/timetable/afterCollegeClient";

// Grid instead of a per-subject card list: a faculty member thinks in terms
// of "what am I teaching on Monday period 3", not a flat list of subjects, so
// this lays their own slots out the same way the HOD/Principal Timetable
// pages do (Day columns x Period rows). Unlike those pages, this never picks
// a single CourseYearTiming for the whole grid - a faculty member's own slots
// can span several course-years with different period configs (e.g. 1st Year
// runs shorter periods than 3rd Year), so the leading "Period" column stays a
// plain number, and each occupied cell resolves its own clock time from ITS
// slot's courseId+year instead - two cells in the same period row can (and
// often do) show different times.

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

export default function TeachingLoadPage() {
  const { user } = useAuth();
  // Settings > Website Display Name > "Individual faculty timetable": the downloads print the Display Name.
  const { nameFor } = useFacultyDisplayNames();
  const [assignments, setAssignments] = useState<TeachingAssignment[]>([]);
  const [timetableSlots, setTimetableSlots] = useState<TimetableSlot[]>([]);
  // The faculty's own elective group periods (their batches only) - drawn in the grid, never counted as teaching load.
  const [electiveDocs, setElectiveDocs] = useState<ElectiveSlotDoc[]>([]);
  const [timings, setTimings] = useState<CourseYearTiming[]>([]);
  // The longest day anywhere in the college, so every faculty member's grid runs from the college's first period to its last.
  const [collegePeriodCount, setCollegePeriodCount] = useState(0);
  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [typeFilter, setTypeFilter] = useState<"ALL" | "THEORY" | "PRACTICAL">("ALL");
  const [refreshKey, setRefreshKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  // Monday of the week currently on screen - navigable via WeekNavigator,
  // defaulting to this calendar week. weekDates pairs positionally with
  // DAYS above, labelling each column with its actual date.
  const [weekStart, setWeekStart] = useState<Date>(() => currentWeekDates()[0]);
  const [currentTab, setCurrentTab] = useState<"weekly" | "semester">("weekly");
  const weekDates = useMemo(() => currentWeekDates(weekStart), [weekStart]);

  useEffect(() => {
    void (async () => {
      setIsLoading(true);
      try {
        const qs = currentTab === "weekly" ? `week=${isoDateKey(weekStart)}` : "declared=1";
        const [assignRes, coursesRes, deptsRes] = await Promise.all([
          fetch(`/api/college/teaching-assignments?${qs}`),
          fetch("/api/college/courses"),
          fetchDepartments(),
        ]);
        if (!assignRes.ok) throw new Error("Unable to load teaching assignments");
        const json = await assignRes.json() as {
          assignments: TeachingAssignment[];
          timetableSlots: TimetableSlot[];
          electiveSlots?: ElectiveSlotDoc[];
        };
        setAssignments(json.assignments ?? []);
        setTimetableSlots(json.timetableSlots ?? []);
        setElectiveDocs(json.electiveSlots ?? []);
        // Timings are asked for BY course id: only then does the API add the
        // shared first year's timing to a managed-branch section (BSC-*, BSM-*
        // ...), which has no timing row of its own. A faculty's own slots span
        // several course-years, so periodTimeFor resolves each cell separately.
        // Merged by id across loads.
        const courseIds = Array.from(new Set([
          ...(json.assignments ?? []).map((a) => a.courseId),
          ...(json.timetableSlots ?? []).map((sl) => sl.courseId),
          ...(json.electiveSlots ?? []).flatMap((s) => (s.memberSections ?? []).map((m) => m.courseId)),
        ].filter(Boolean))).slice(0, 30);
        const timingsRes = await fetch(`/api/college/course-year-timings${courseIds.length ? `?courseId=${courseIds.join(",")}` : ""}`);
        if (timingsRes.ok) {
          const timingsJson = await timingsRes.json() as { timings: CourseYearTiming[] };
          setTimings((prev) => {
            const byKey = new Map(prev.map((t) => [`${t.courseId}_${t.year}`, t]));
            for (const t of timingsJson.timings ?? []) byKey.set(`${t.courseId}_${t.year}`, t);
            return Array.from(byKey.values());
          });
        }
        // The college-wide period count (first to last period of the college day), whatever this faculty teaches.
        try {
          const allTimingsRes = await fetch("/api/college/course-year-timings");
          if (allTimingsRes.ok) {
            const allJson = await allTimingsRes.json() as { timings?: CourseYearTiming[] };
            setCollegePeriodCount((allJson.timings ?? []).reduce((max, t) => Math.max(max, t.periods?.length || t.numberOfPeriods || 0), 0));
          }
        } catch { /* the faculty's own timings still set the grid */ }
        // Course short codes and department codes - needed only for the
        // downloaded PDF's short "B.TECH II ECE-A" style sub-line, never the
        // on-screen grid (which still shows the full course name/ordinal
        // year, unchanged).
        if (coursesRes.ok) {
          const coursesJson = await coursesRes.json() as { courses?: Course[] };
          setCourses(coursesJson.courses ?? []);
        }
        if (deptsRes.ok) {
          const deptsJson = await deptsRes.json() as { departments?: Department[] };
          setDepartments(deptsJson.departments ?? []);
        }
      } catch {
        toast({ variant: "destructive", title: "Unable to load teaching load" });
      } finally {
        setIsLoading(false);
      }
    })();
  }, [weekStart, currentTab, refreshKey]);

  const electiveView = useMemo(() => electiveFacultyView(electiveDocs), [electiveDocs]);
  const allTimetableSlots = [...timetableSlots, ...electiveView.slots];
  const assignmentById = new Map([...assignments, ...electiveView.assignments].map((a) => [a.id, a]));
  const filteredSlots = filterFacultyTimetableSlots(allTimetableSlots, { includeSubstitutes: true });
  // Every period of the college day, not just the ones with a class in them: the longest day among the
  // loaded course-year timings, or a placed slot beyond it.
  const timingPeriodCount = timings.reduce((max, t) => Math.max(max, t.periods?.length || t.numberOfPeriods || 0), 0);
  const maxPeriod = filteredSlots.reduce((max, s) => (isAfterCollegePeriod(s.periodNumber) ? max : Math.max(max, s.periodNumber)), Math.max(timingPeriodCount, collegePeriodCount));
  // The regular periods, then an After-College column for each Honors / Minor period this person has.
  const periods = facultyGridPeriods(maxPeriod, filteredSlots);
  const [afterByYear, setAfterByYear] = useState<AfterCollegeByYear>({});
  useEffect(() => { void fetchAfterCollegeByYear().then(setAfterByYear); }, []);


    // Each course-year's own period-by-period breakdown, resolved once up
  // front (falls back to the plain numberOfPeriods/periodDurationMinutes
  // formula for a course-year the HOD hasn't broken down yet - same
  // fallback the HOD/Principal Timetable pages use).
  const periodsByCourseYear = new Map<string, PeriodTiming[]>(
    timings.map((t) => [
      `${t.courseId}_${t.year}`,
      t.periods && t.periods.length > 0 ? t.periods : defaultPeriodTimings(t),
    ]),
  );
  function periodTimeFor(courseId: string | undefined, year: number | undefined, period: number) {
    if (!courseId || !year) return undefined;
    if (isAfterCollegePeriod(period)) return afterTimingFor(afterByYear, year, period);
    return periodsByCourseYear.get(`${courseId}_${year}`)?.find((p) => p.period === period);
  }

  // Periods a lunch/short break follows, for a slot's own course-year - a merged
  // cell is cut there.
  function breakAfterFor(slot: TimetableSlot) {
    const t = timings.find((x) => x.courseId === slot.courseId && x.year === slot.year);
    const set = new Set<number>();
    if (t?.lunchBreak?.afterPeriod != null) set.add(t.lunchBreak.afterPeriod);
    for (const b of t?.shortBreaks ?? []) set.add(b.afterPeriod);
    return set;
  }

  const { collegeInfo } = useCollegeInfo();
  const college = collegeInfo ?? undefined;
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  // Current / Upcoming / Past, Weekly / Semester under Current, and the "include upcoming timetable?" question before a PDF download.
  const [view, setView] = useState<"current" | "upcoming" | "past">("current");
  const [askDownload, setAskDownload] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);

  // The sheet as it downloads and prints: letterhead, grid, class list and signatures. Also what the page shows.
  // Weekly Timetable keeps substitutions/adjustments (`substitute_*`); Semester Timetable is the declared base timetable.
  function activeCurrentSlots() {
    return filterFacultyTimetableSlots(allTimetableSlots, { includeSubstitutes: currentTab === "weekly" })
      .filter((s) => typeFilter === "ALL" || s.subjectType === typeFilter);
  }

  function buildSheetHtml() {
    const slots = activeCurrentSlots();
    const semesterNums = Array.from(new Set(slots.map((sl) => sl.semester).filter((n): n is number => n != null))).sort((a, b) => a - b);
    return buildFacultyTimetablePdfHtml({
      facultyName: nameFor("individualTimetable", { uid: user?.uid }, user?.name ?? ""),
      departmentName: user?.department,
      semesterLabel: semesterNums.length > 0 ? semesterNums.join(", ") : "—",
      weekStart,
      weekEnd: weekDates[weekDates.length - 1],
      days: DAYS,
      periods,
      slots,
      assignmentById,
      periodTimeFor,
      breakAfter: breakAfterFor,
      courseCodeById: new Map(courses.map((c) => [c.id, c.code || c.name])),
      departments,
      formatDMY,
      college,
    });
  }

  async function downloadPdf(includeUpcoming: boolean) {
    setIsExportingPdf(true);
    try {
      const hasCurrentSheet = periods.length > 0 && filteredSlots.length > 0;
      const upcoming = includeUpcoming
        ? await fetchUpcomingSheetHtmls({
            // A semester this sheet already shows (its class work starts this week) is not printed again as "upcoming".
            skipSemesters: semesterSheetKeys(hasCurrentSheet ? activeCurrentSlots() : []),
            name: nameFor("individualTimetable", { uid: user?.uid }, user?.name ?? ""),
            department: user?.department,
            courses,
            departments,
            college,
          })
        : [];
      const htmls = [...(hasCurrentSheet ? [buildSheetHtml()] : []), ...upcoming];
      if (htmls.length === 0) {
        toast({ title: "Nothing to download", description: "No classes are running this week and no upcoming semester is placed yet." });
        return;
      }
      const file = currentTab === "weekly"
        ? `Weekly-Timetable-${isoDateKey(weekStart)}.pdf`
        : "Semester-Timetable.pdf";
      if (htmls.length === 1) await renderHtmlToPdf(htmls[0], file);
      else await renderMultiHtmlToPdf(htmls, file);
      toast({ title: "Timetable downloaded", description: `Saved as PDF${upcoming.length ? ` (with ${upcoming.length} upcoming)` : ""}` });
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "Download failed", description: "Unable to generate PDF" });
    } finally {
      setIsExportingPdf(false);
    }
  }

  async function downloadXlsx() {
    if (periods.length === 0) return;
    setIsExportingXlsx(true);
    try {
      const slots = activeCurrentSlots();
      const semesterNums = Array.from(new Set(slots.map((s) => s.semester).filter((n): n is number => n != null))).sort((a, b) => a - b);
      const courseCodeById = new Map(courses.map((c) => [c.id, c.code || c.name]));
      const file = currentTab === "weekly"
        ? `Weekly-Timetable-${isoDateKey(weekStart)}.xlsx`
        : "Semester-Timetable.xlsx";
      await downloadFacultyTimetableXlsx(
        {
          facultyName: nameFor("individualTimetable", { uid: user?.uid }, user?.name ?? ""),
          semesterLabel: semesterNums.length > 0 ? semesterNums.join(", ") : "—",
          weekStart,
          weekEnd: weekDates[weekDates.length - 1],
          days: DAYS,
          periods,
          slots,
          assignmentById,
          periodTimeFor,
          courseCodeById,
          departments,
          formatDMY,
          departmentName: user?.department,
          college,
        },
        file
      );
      toast({ title: "Timetable exported", description: "Saved as Excel spreadsheet" });
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "Export failed", description: "Unable to export spreadsheet" });
    } finally {
      setIsExportingXlsx(false);
    }
  }

  function handlePrint() {
    if (periods.length === 0) return;
    const html = buildSheetHtml();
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

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Timetable"
          description="Displays the faculty member's assigned courses, total weekly teaching hours, and detailed period-wise timetable."
        />
        <div className="h-96 rounded-lg border bg-muted/30 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Timetable"
        description="Displays the faculty member's assigned courses, total weekly teaching hours, and detailed period-wise timetable."
      />

      <SegmentedTabs
        options={[{ key: "current", label: "Current" }, { key: "upcoming", label: "Upcoming" }, { key: "past", label: "Past" }]}
        value={view}
        onChange={(k) => setView(k as typeof view)}
      />

      {view === "current" && (
        <div className="space-y-4">
          <SegmentedTabs
            options={[{ key: "weekly", label: "Weekly Timetable" }, { key: "semester", label: "Semester Timetable" }]}
            value={currentTab}
            onChange={(k) => setCurrentTab(k as typeof currentTab)}
          />

          {filteredSlots.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {currentTab === "weekly"
                ? "No classes are running for you this week. Semesters that have not started are under Upcoming, and those whose class work has ended are under Past."
                : "No semester timetable is declared for you yet. Semesters that have not started are under Upcoming, and those whose class work has ended are under Past."}
              <div className="mt-3">
                <Button size="sm" variant="outline" onClick={() => setAskDownload(true)} disabled={isExportingPdf}>
                  <FileDown className="h-3.5 w-3.5 mr-1.5" />
                  {isExportingPdf ? "Generating PDF..." : "Download PDF (with upcoming)"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {currentTab === "weekly" ? <WeekNavigator weekStart={weekStart} onChange={setWeekStart} /> : <div />}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Show:</span>
                  {(["ALL", "THEORY", "PRACTICAL"] as const).map((t) => (
                    <Button key={t} size="sm" variant={typeFilter === t ? "default" : "outline"} onClick={() => setTypeFilter(t)}>
                      {t === "ALL" ? "All" : t === "THEORY" ? "Theory" : "Practical"}
                    </Button>
                  ))}

                  <LoadButton dirty={false} loading={isLoading} onClick={() => setRefreshKey((k) => k + 1)} className="h-9 px-3 text-xs" />
                  <Button size="sm" variant="outline" onClick={() => setAskDownload(true)} disabled={isExportingPdf}>
                    <FileDown className="h-3.5 w-3.5 mr-1.5" />
                    {isExportingPdf ? "Generating PDF..." : "PDF"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={downloadXlsx} disabled={isExportingXlsx}>
                    <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />
                    {isExportingXlsx ? "Exporting Excel..." : "Excel"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={handlePrint}>
                    <Printer className="h-3.5 w-3.5 mr-1.5" />
                    Print
                  </Button>
                </div>
              </div>
              <TimetableSheetPreview html={buildSheetHtml()} title={currentTab === "weekly" ? "Weekly Timetable" : "Semester Timetable"} />
            </>
          )}
        </div>
      )}

      {view === "upcoming" && <UpcomingSemesterTimetables emptyText="No upcoming semester timetable is placed for you yet. It appears here once the HOD places your periods for a semester that has not started." />}

      {view === "past" && <PastSemesterTimetables displayName={nameFor("individualTimetable", { uid: user?.uid }, user?.name ?? "")} />}

      <IncludeUpcomingDialog open={askDownload} onCancel={() => setAskDownload(false)} onConfirm={(include) => { setAskDownload(false); void downloadPdf(include); }} />
    </div>
  );
}
