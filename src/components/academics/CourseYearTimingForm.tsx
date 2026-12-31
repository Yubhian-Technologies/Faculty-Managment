"use client";

import { useEffect, useState } from "react";
import { firstSemesterOfYear } from "@/lib/college/courseYears";
import { Plus, X, Clock, CalendarRange, Coffee, CheckCircle2, AlertCircle, GraduationCap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { classYearLabel } from "@/lib/academic/format";
import { isTransientFailure, readJsonOrNull, unexpectedResponseMessage } from "@/lib/client/apiResponse";
import { stripLeadingZeros, toDateInputValue, dmy } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import { canSetSemesterDates } from "@/lib/college/semesterDates";
import { breakError, dayShapeChanged } from "@/lib/timetable/timingRules";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Checkbox } from "@/components/ui/checkbox";
import { classWorkEndFields, copyBody, loadTimingRows, type TimingRow } from "@/components/timings/classTimingsData";
import type { BreakConfig, CourseYearTiming } from "@/types";
import { semLabel } from "@/lib/academic/format";

// Dates are "YYYY-MM-DD". Class-work dates may be left blank = the semester's own start / end (lib/college/semesterDates.ts).
type SemesterRangeForm = { semester: number; startDate: string; classWorkStart: string; classWorkEnd: string; classWorkExtendedTo: string; endDate: string };

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function formatDuration(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// Every period back-to-back plus every break's duration, wherever it falls -
// the same shape defaultPeriodTimings (lib/timetable/buildGrid.ts) lays the
// day out in, just summed instead of walked period-by-period, so this stays
// correct even while a break's "After Period #" temporarily points past the
// current period count mid-edit.
function requiredMinutes(f: Pick<TimingForm, "numberOfPeriods" | "periodDurationMinutes" | "lunchBreak" | "shortBreaks">): number {
  const periods = Number(f.numberOfPeriods) || 0;
  const perPeriod = Number(f.periodDurationMinutes) || 0;
  const breaksTotal = (f.lunchBreak?.durationMinutes || 0) + f.shortBreaks.reduce((sum, sb) => sum + (sb.durationMinutes || 0), 0);
  return periods * perPeriod + breaksTotal;
}

type TimingForm = {
  collegeStartTime: string;
  collegeEndTime: string;
  numberOfPeriods: string;
  periodDurationMinutes: string;
  lunchBreak: BreakConfig;
  shortBreaks: BreakConfig[];
  numberOfSemesters: string;
  semesters: SemesterRangeForm[];
};

const EMPTY_TIMING_FORM: TimingForm = {
  collegeStartTime: "09:00",
  collegeEndTime: "16:30",
  numberOfPeriods: "7",
  periodDurationMinutes: "50",
  lunchBreak: { afterPeriod: 4, durationMinutes: 40 },
  shortBreaks: [],
  numberOfSemesters: "0",
  semesters: [],
};

// Rebuilds the semesters array to exactly `count` rows, numbered 1..count in
// order - the row count is now the single source of truth for how many
// semesters this course-year has (Office picks the count first), so a
// semester's own number is no longer freely typed and can't end up
// duplicated or out of sequence. Existing rows keep whatever dates they
// already had (by position); growing the count appends blank new rows,
// shrinking it drops from the end.
// `firstSemester` is the number this year's first semester gets by default (firstSemesterOfYear - from the
// earlier years' own semester setup, not an assumed two per year).
function resizeSemesters(current: SemesterRangeForm[], count: number, firstSemester: number = 1): SemesterRangeForm[] {
  const next = current.slice(0, count).map((s, i) => ({
    ...s,
    semester: s.semester || firstSemester + i,
  }));
  for (let i = next.length; i < count; i++) {
    next.push({ semester: firstSemester + i, startDate: "", classWorkStart: "", classWorkEnd: "", classWorkExtendedTo: "", endDate: "" });
  }
  return next;
}

interface CourseYearTimingFormProps {
  departmentId: string;
  courseId: string;
  year: number;
  /**
   * Displayed in the "editing Year N of <course>" strip above the form. Purely
   * presentational - the page header already names the year, but this form is
   * two columns of scroll and the header is long gone by the time you're in the
   * bottom of it, with no other mention of the year anywhere in the left column.
   */
  courseName?: string;
  // Called after a successful save - the caller decides where "back" means
  // (Principal's own department page vs Office's Department/Course/Year
  // picker), rather than this shared form hardcoding a redirect.
  onSaved: () => void;
  onCancel: () => void;
  // The department that sets a shared year's timings, when the caller knows the names.
  departmentName?: (departmentId: string) => string | undefined;
  // Opens the timings a shared year follows, where the caller has a page for them.
  onOpenSource?: (departmentId: string, courseId: string) => void;
  // One set of hours for a whole year (College Office > Class Timings > Set For A Whole Year): every department's row of
  // that year, each saved with the hours below; semester dates are left as they are.
  yearWideRows?: TimingRow[];
}

// The "set the college day's overall bounds" form (start/end time, period
// count/length, lunch + short breaks) POSTed to /api/college/course-year-
// timings - shared by whichever roles can set it (Principal always;
// COLLEGE_OFFICE too, see that route's own role list) so the form only
// exists once. The HOD-only period-by-period clock-time breakdown (PATCH,
// filled in on top of these bounds) is a separate, finer-grained privilege
// not part of this form - see hod/timetable's own editor for that.
export function CourseYearTimingForm({ departmentId, courseId, year, courseName, onSaved, onCancel, onOpenSource, departmentName, yearWideRows }: CourseYearTimingFormProps) {
  // Semester dates are set by the Principal / College Admin (normalized to PRINCIPAL); the College Office sees them
  // read-only and still saves the day's timings (the server refuses a changed date from anyone else).
  const canEditDates = canSetSemesterDates(useAuthStore((st) => st.user));
  const [timingForm, setTimingForm] = useState<TimingForm>(EMPTY_TIMING_FORM);
  // Default number of this year's first semester - from the course's earlier years' own semester setup.
  const yearLabel = classYearLabel(year, courseName);
  const [firstSemester, setFirstSemester] = useState(() => firstSemesterOfYear(year));
  const [loading, setLoading] = useState(true);
  // A failed load must never show the blank defaults: saving them would replace the real timings and dates.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The stored row behind the form: this year's own, or (inheritedFromCourseId) the shared one it follows.
  const [saved, setSaved] = useState<(CourseYearTiming & { inheritedFromCourseId?: string }) | null>(null);
  const [separate, setSeparate] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pickedTargets, setPickedTargets] = useState<Set<string>>(() => new Set((yearWideRows ?? []).filter((r) => r.status !== "SHARED").map((r) => r.key)));
  // The current academic session's own dates, when the Principal has set
  // them (AcademicSession.startDate/endDate - optional). Used only for the
  // submit-time bounds check below; the server (course-year-timings POST)
  // enforces the same rule regardless, this is just earlier feedback.
  const [sessionBounds, setSessionBounds] = useState<{ label?: string; startDate: string; endDate: string } | null>(null);

  useEffect(() => {
    fetch("/api/college/academic-sessions")
      .then((r) => r.json() as Promise<{ academicSessions?: { label?: string; isCurrent?: boolean; startDate?: string; endDate?: string }[] }>)
      .then((d) => {
        const current = (d.academicSessions ?? []).find((s) => s.isCurrent);
        if (current?.startDate && current?.endDate) {
          setSessionBounds({ label: current.label, startDate: current.startDate, endDate: current.endDate });
        }
      })
      .catch(() => { /* non-critical - falls back to server-side-only enforcement */ });
  }, []);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setLoadFailed(false);
      setSeparate(false);
      try {
        const url = `/api/college/course-year-timings?courseId=${encodeURIComponent(courseId)}`;
        let res = await fetch(url);
        let body = await readJsonOrNull<{ timings?: CourseYearTiming[]; error?: string }>(res);
        if (isTransientFailure(res.status, body)) {
          await new Promise((r) => setTimeout(r, 1200));
          res = await fetch(url);
          body = await readJsonOrNull<{ timings?: CourseYearTiming[]; error?: string }>(res);
        }
        if (!body) throw new Error(unexpectedResponseMessage("load the timings", res.status));
        if (!res.ok) throw new Error(body.error || "Unable to load the timings.");
        const data = { timings: body.timings ?? [] } as { timings: CourseYearTiming[] };
        setFirstSemester(firstSemesterOfYear(year, (data.timings ?? []).map((t) => ({ year: Number(t.year), semesters: t.semesters }))));
        const existing = data.timings.find((t) => t.year === year);
        setSaved(existing ?? null);
        setTimingForm(
          existing
            ? {
                collegeStartTime: existing.collegeStartTime,
                collegeEndTime: existing.collegeEndTime,
                numberOfPeriods: String(existing.numberOfPeriods),
                periodDurationMinutes: String(existing.periodDurationMinutes),
                lunchBreak: existing.lunchBreak,
                shortBreaks: existing.shortBreaks ?? [],
                numberOfSemesters: String((existing.semesters ?? []).length),
                semesters: (existing.semesters ?? [])
                  .slice()
                  .sort((a, b) => a.semester - b.semester)
                  .map((s) => ({
                    semester: s.semester,
                    startDate: toDateInputValue(s.startDate),
                    classWorkStart: s.classWorkStart ? toDateInputValue(s.classWorkStart) : "",
                    ...classWorkEndFields(s),
                    endDate: toDateInputValue(s.endDate),
                  })),
              }
            : EMPTY_TIMING_FORM
        );
      } catch (err) {
        setLoadFailed(true);
        toast({ variant: "destructive", title: "Unable to load timings", description: err instanceof Error ? err.message : undefined });
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [courseId, year, attempt]);

  const sharedFrom = saved?.inheritedFromCourseId;
  // A separate copy carries the shared semester dates, which only the Principal / College Admin may write.
  const canSeparate = canEditDates || !(saved?.semesters ?? []).length;
  const locked = !!sharedFrom && !separate;

  function addShortBreak() {
    setTimingForm((f) => ({ ...f, shortBreaks: [...f.shortBreaks, { afterPeriod: 1, durationMinutes: 10 }] }));
  }
  function updateShortBreak(idx: number, patch: Partial<BreakConfig>) {
    setTimingForm((f) => {
      const next = [...f.shortBreaks];
      next[idx] = { ...next[idx], ...patch };
      return { ...f, shortBreaks: next };
    });
  }
  function removeShortBreak(idx: number) {
    setTimingForm((f) => ({ ...f, shortBreaks: f.shortBreaks.filter((_, i) => i !== idx) }));
  }

  function setNumberOfSemesters(value: string) {
    const count = Math.max(0, Number(value) || 0);
    setTimingForm((f) => ({ ...f, numberOfSemesters: String(count), semesters: resizeSemesters(f.semesters, count, firstSemester) }));
  }
  function updateSemester(idx: number, patch: Partial<SemesterRangeForm>) {
    setTimingForm((f) => {
      const next = [...f.semesters];
      next[idx] = { ...next[idx], ...patch };
      return { ...f, semesters: next };
    });
  }

  // Available window is only meaningful once both clock times are set and
  // End is actually after Start - a blank/backwards window can't be judged
  // "does it fit", so the fit check is skipped (not falsely flagged) until then.
  const availableMinutes = timingForm.collegeStartTime && timingForm.collegeEndTime
    ? toMinutes(timingForm.collegeEndTime) - toMinutes(timingForm.collegeStartTime)
    : null;
  const totalRequiredMinutes = requiredMinutes(timingForm);
  const exceedsAvailableTime = availableMinutes !== null && availableMinutes > 0 && totalRequiredMinutes > availableMinutes;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!timingForm.numberOfPeriods || !timingForm.periodDurationMinutes) {
      toast({ variant: "destructive", title: "Number of periods and period duration are required" });
      return;
    }
    if (availableMinutes !== null && availableMinutes <= 0) {
      toast({ variant: "destructive", title: "College End Time must be after College Start Time" });
      return;
    }
    if (exceedsAvailableTime) {
      toast({
        variant: "destructive",
        title: "Periods and breaks don't fit in the college day",
        description: `They need ${formatDuration(totalRequiredMinutes)}, but only ${formatDuration(availableMinutes ?? 0)} is available between ${timingForm.collegeStartTime} and ${timingForm.collegeEndTime}.`,
      });
      return;
    }
    const badBreak = breakError(Number(timingForm.numberOfPeriods), timingForm.lunchBreak, timingForm.shortBreaks);
    if (badBreak) {
      toast({ variant: "destructive", title: badBreak });
      return;
    }
    if (timingForm.semesters.some((s) => !s.startDate || !s.endDate)) {
      toast({ variant: "destructive", title: "Every semester needs both a start and end date" });
      return;
    }
    if (timingForm.semesters.some((s) => s.startDate > s.endDate)) {
      toast({ variant: "destructive", title: "A semester's end date can't be before its start date" });
      return;
    }
    const outOfOrder = timingForm.semesters.find((s) => {
      const cwStart = s.classWorkStart || s.startDate;
      const cwEnd = s.classWorkEnd || s.endDate;
      return cwStart < s.startDate || cwEnd < cwStart || s.endDate < cwEnd;
    });
    if (outOfOrder) {
      toast({ variant: "destructive", title: `Semester ${semLabel(outOfOrder.semester, year)}: the dates must run Semester Start, Class-Work Start, Class-Work End, Semester End` });
      return;
    }
    const badExtension = timingForm.semesters.find((s) => s.classWorkExtendedTo && (s.classWorkExtendedTo <= (s.classWorkEnd || s.endDate) || s.classWorkExtendedTo > s.endDate));
    if (badExtension) {
      toast({ variant: "destructive", title: `Semester ${semLabel(badExtension.semester, year)}: Class-Work Extended To must be after the Class-Work End and not after the Semester End.` });
      return;
    }
    if (sessionBounds) {
      const outOfBounds = timingForm.semesters.find(
        (s) => s.startDate < sessionBounds.startDate || s.endDate > sessionBounds.endDate
      );
      if (outOfBounds) {
        toast({
          variant: "destructive",
          title: `Semester ${semLabel(outOfBounds.semester, year)} falls outside the ${sessionBounds.label ?? "current"} academic year`,
          description: `Academic year runs ${dmy(sessionBounds.startDate)} to ${dmy(sessionBounds.endDate)}.`,
        });
        return;
      }
    }
    const replacesPeriodTimes = !yearWideRows && !sharedFrom && !!saved?.periods?.length && dayShapeChanged(saved, {
      collegeStartTime: timingForm.collegeStartTime,
      collegeEndTime: timingForm.collegeEndTime,
      numberOfPeriods: Number(timingForm.numberOfPeriods),
      periodDurationMinutes: Number(timingForm.periodDurationMinutes),
      lunchBreak: timingForm.lunchBreak,
      shortBreaks: timingForm.shortBreaks,
    });
    if (replacesPeriodTimes) {
      setConfirmReplace(true);
      return;
    }
    await save();
  }

  async function save() {
    setIsSaving(true);
    try {
      const payload = JSON.stringify({
        departmentId,
        courseId,
        year,
        collegeStartTime: timingForm.collegeStartTime,
        collegeEndTime: timingForm.collegeEndTime,
        numberOfPeriods: Number(timingForm.numberOfPeriods),
        periodDurationMinutes: Number(timingForm.periodDurationMinutes),
        lunchBreak: timingForm.lunchBreak,
        shortBreaks: timingForm.shortBreaks,
        semesters: timingForm.semesters,
      });
      const yearWideTargets = (yearWideRows ?? []).filter((r) => r.status !== "SHARED" && pickedTargets.has(r.key));
      const send = () => yearWideRows ? Promise.resolve(new Response("{}")) : fetch("/api/college/course-year-timings", { method: "POST", headers: { "Content-Type": "application/json" }, body: payload });
      let res = await send();
      let failure = res.ok ? null : await readJsonOrNull<{ error?: string }>(res);
      // Saving the same timings twice is harmless, so a server-side failure that is not our route's own JSON answer
      // (a hosting error page, a gateway timeout) gets one more try before the person sees an error.
      if (!res.ok && isTransientFailure(res.status, failure)) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        res = await send();
        failure = res.ok ? null : await readJsonOrNull<{ error?: string }>(res);
      }
      if (!res.ok) {
        throw new Error(failure?.error ?? (failure === null ? unexpectedResponseMessage("save the timings", res.status) : "Unable to save timings"));
      }
      const targets = yearWideTargets;
      if (targets.length) {
        // Read again first, so each department keeps the semester dates it has now.
        const fresh = new Map((await loadTimingRows()).rows.map((r) => [r.key, r]));
        const failedNames: string[] = [];
        for (const target of targets) {
          const r = await fetch("/api/college/course-year-timings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(copyBody({
              collegeStartTime: timingForm.collegeStartTime,
              collegeEndTime: timingForm.collegeEndTime,
              numberOfPeriods: Number(timingForm.numberOfPeriods),
              periodDurationMinutes: Number(timingForm.periodDurationMinutes),
              lunchBreak: timingForm.lunchBreak,
              shortBreaks: timingForm.shortBreaks,
            }, fresh.get(target.key) ?? target)),
          });
          if (!r.ok) failedNames.push(target.departmentName);
        }
        if (failedNames.length) {
          toast({ variant: "destructive", title: `Timings saved for ${yearLabel}, but unable to apply them to ${failedNames.join(", ")}.` });
          onSaved();
          return;
        }
        toast({ variant: "success", title: `Timings saved for ${yearLabel} and ${targets.length} other ${targets.length === 1 ? "department" : "departments"}.` });
        onSaved();
        return;
      }
      toast({ variant: "success", title: `Timings saved for ${yearLabel}` });
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save timings" });
    } finally {
      setIsSaving(false);
      setConfirmReplace(false);
    }
  }

  if (loading) {
    return <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />;
  }

  if (loadFailed) {
    return (
      <div className="space-y-3 rounded-xl border p-6 text-center">
        <p className="text-sm text-destructive">Unable to load the timings. Nothing has been changed.</p>
        <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>Try Again</Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="@container space-y-6">
      {/* Which year this is, kept in view for the whole form. Every field below
          writes to this one course-year, so editing the wrong one silently
          overwrites a year you weren't looking at - and the page header naming
          it scrolls off the top long before the last semester date. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
        <GraduationCap className="h-4 w-4 shrink-0 text-primary" />
        <p className="text-sm">
          <span className="text-muted-foreground">{yearWideRows ? "The college hours, periods and breaks set below apply to the departments you tick at the bottom. Semester dates are not changed." : "The class timings, breaks and academic dates set below will apply only to this year."}</span>
        </p>
      </div>

      {!saved && (
        <p className="text-sm text-muted-foreground">Not set yet. The values below are suggestions and apply only after you save.</p>
      )}

      {sharedFrom && (
        <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/10 px-4 py-3 text-sm">
          <p>
            {saved && departmentName?.(saved.departmentId)
              ? `This year has no timings of its own. It follows ${departmentName(saved.departmentId)}, so a change there changes it too.`
              : "This year follows another department's timings."}
            {separate ? " Saving creates separate timings for this year; later changes to the shared ones will not reach it." : ""}
            {!separate && !canSeparate ? " Edit them where they are set, or ask the Principal or the College Admin to set separate timings." : ""}
          </p>
          {!separate && (
            <div className="flex flex-wrap gap-2">
              {onOpenSource && saved && (
                <Button type="button" size="sm" onClick={() => onOpenSource(saved.departmentId, sharedFrom)}>Edit Shared Timings</Button>
              )}
              {canSeparate && (
                <Button type="button" size="sm" variant="outline" onClick={() => setSeparate(true)}>Set Separate Timings</Button>
              )}
            </div>
          )}
        </div>
      )}

      <fieldset disabled={locked} className="grid min-w-0 grid-cols-1 items-start gap-6 @4xl:grid-cols-2">
        <div className="space-y-6">
          <Card className="rounded-xl border shadow-xs">
            <CardHeader className="pb-4">
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                College Hours & Periods
              </CardTitle>
              <CardDescription>Define the start and end of the college day and the length of each period.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>College Start Time</Label>
                  <Input
                    type="time"
                    value={timingForm.collegeStartTime}
                    onChange={(e) => setTimingForm((f) => ({ ...f, collegeStartTime: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>College End Time</Label>
                  <Input
                    type="time"
                    value={timingForm.collegeEndTime}
                    onChange={(e) => setTimingForm((f) => ({ ...f, collegeEndTime: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Number of Teaching Periods</Label>
                  <Input
                    type="number"
                    min={1}
                    value={timingForm.numberOfPeriods}
                    onChange={(e) => setTimingForm((f) => ({ ...f, numberOfPeriods: stripLeadingZeros(e.target.value) }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Period Duration (minutes)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={timingForm.periodDurationMinutes}
                    onChange={(e) => setTimingForm((f) => ({ ...f, periodDurationMinutes: stripLeadingZeros(e.target.value) }))}
                  />
                </div>
              </div>

              {/* Day Time Budget Card */}
              <div
                className={`rounded-lg border p-3.5 text-xs ${
                  exceedsAvailableTime
                    ? "border-destructive/50 bg-destructive/10 text-destructive"
                    : "border-border/60 bg-muted/20 text-muted-foreground"
                }`}
              >
                <div className="flex items-center gap-2">
                  {exceedsAvailableTime ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                  )}
                  <p>
                    Periods + breaks total: <strong className="text-foreground">{formatDuration(totalRequiredMinutes)}</strong>
                    {availableMinutes !== null && availableMinutes > 0 && (
                      <> of <strong className="text-foreground">{formatDuration(availableMinutes)}</strong> available ({timingForm.collegeStartTime} – {timingForm.collegeEndTime})</>
                    )}
                  </p>
                </div>
                {exceedsAvailableTime && (
                  <p className="mt-1.5 pl-6 font-medium text-destructive">
                    Exceeds the college day by {formatDuration(totalRequiredMinutes - (availableMinutes ?? 0))}. Adjust periods or breaks.
                  </p>
                )}
                {availableMinutes !== null && availableMinutes <= 0 && (
                  <p className="mt-1.5 pl-6 font-medium text-destructive">College End Time must be after College Start Time.</p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Breaks & Recess Card */}
          <Card className="rounded-xl border shadow-xs">
            <CardHeader className="pb-4">
              <CardTitle className="text-base flex items-center gap-2">
                <Coffee className="h-4 w-4 text-primary" />
                Lunch & Recess Breaks
              </CardTitle>
              <CardDescription>Configure the lunch break and any short breaks.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label className="font-semibold text-xs text-foreground uppercase tracking-wider">Lunch Break</Label>
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg border bg-muted/15">
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">After Period #</p>
                    <Input
                      type="number"
                      min={1}
                      value={timingForm.lunchBreak.afterPeriod}
                      onChange={(e) => setTimingForm((f) => ({ ...f, lunchBreak: { ...f.lunchBreak, afterPeriod: Number(e.target.value) } }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">Duration (minutes)</p>
                    <Input
                      type="number"
                      min={0}
                      value={timingForm.lunchBreak.durationMinutes}
                      onChange={(e) => setTimingForm((f) => ({ ...f, lunchBreak: { ...f.lunchBreak, durationMinutes: Number(e.target.value) } }))}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-border/50">
                <div className="flex items-center justify-between">
                  <Label className="font-semibold text-xs text-foreground uppercase tracking-wider">Short Recess Breaks</Label>
                  <Button type="button" variant="outline" size="sm" onClick={addShortBreak} className="h-7 text-xs">
                    <Plus className="h-3 w-3 mr-1" />Add Short Break
                  </Button>
                </div>
                {timingForm.shortBreaks.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic py-1">No short breaks configured for this year.</p>
                ) : (
                  <div className="space-y-2">
                    {timingForm.shortBreaks.map((sb, idx) => (
                      <div key={idx} className="flex items-center gap-2 rounded-lg border bg-muted/15 p-2.5">
                        <div className="flex-1 grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">After Period #</p>
                            <Input
                              type="number"
                              min={1}
                              value={sb.afterPeriod}
                              onChange={(e) => updateShortBreak(idx, { afterPeriod: Number(e.target.value) })}
                            />
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">Duration (minutes)</p>
                            <Input
                              type="number"
                              min={1}
                              value={sb.durationMinutes}
                              onChange={(e) => updateShortBreak(idx, { durationMinutes: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => removeShortBreak(idx)}>
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          {!yearWideRows && (
          <Card className="rounded-xl border shadow-xs">
            <CardHeader className="pb-4">
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarRange className="h-4 w-4 text-primary" />
                Semester Calendar Ranges
              </CardTitle>
              <CardDescription>
                For each semester, set the start and end dates for semester & attendance.{!canEditDates && " Set by the Principal or the College Admin."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {sessionBounds && (
                <div className="rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{sessionBounds.label ?? "Academic Session"}:</span> {dmy(sessionBounds.startDate)} to {dmy(sessionBounds.endDate)}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="num-semesters">Number of Semesters in {yearLabel}</Label>
                <Input
                  id="num-semesters"
                  type="number"
                  min={0}
                  max={6}
                  value={timingForm.numberOfSemesters}
                  disabled={!canEditDates}
                  onChange={(e) => setNumberOfSemesters(stripLeadingZeros(e.target.value))}
                  className="max-w-[12rem]"
                />
              </div>

              {timingForm.semesters.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  0 semesters configured. Enter a number above to define semester durations.
                </div>
              ) : (
                <div className="space-y-3 pt-2">
                  {timingForm.semesters.map((s, idx) => (
                    <div key={idx} className="rounded-lg border bg-card p-3.5 space-y-2 shadow-2xs">
                      <div className="flex items-center justify-between pb-1 border-b border-border/40">
                        <span className="text-xs font-bold text-foreground">Semester #{s.semester}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-muted-foreground">Sem No:</span>
                          <Input
                            type="number"
                            min={1}
                            max={12}
                            className="h-6 w-14 text-xs text-center px-1 py-0 font-bold"
                            value={s.semester}
                            disabled={!canEditDates}
                            onChange={(e) => updateSemester(idx, { semester: Math.max(1, Number(e.target.value) || 1) })}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 pt-1">
                        {([
                          ["startDate", "Commencement of Sem", ""],
                          ["classWorkStart", "Commencement of Classwork", "Blank = Commencement of Sem"],
                          ["classWorkEnd", "Class-Work End", "Blank = Semester End"],
                          ["classWorkExtendedTo", "Class-Work Extended To", "Optional. Class work runs until this date"],
                          ["endDate", "Semester End", ""],
                        ] as const).map(([key, label, hint]) => (
                          <div key={key} className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">{label}</Label>
                            <Input
                              type="date"
                              value={s[key]} min={key === "endDate" ? s.startDate || undefined : key === "classWorkEnd" ? s.classWorkStart || s.startDate || undefined : undefined}
                              disabled={!canEditDates}
                              onChange={(e) => updateSemester(idx, { [key]: e.target.value })}
                              className="text-xs"
                            />
                            {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          )}
        </div>
      </fieldset>

      <ConfirmDialog
        open={confirmReplace}
        onOpenChange={setConfirmReplace}
        title="Replace Period Times?"
        description="Period-by-period times were set for this year. Saving replaces them with times worked out from the hours, periods and breaks entered here."
        confirmLabel="Save and Replace"
        onConfirm={save}
        loading={isSaving}
      />

      {yearWideRows && (
        <Card className="rounded-xl border shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base">Apply To Departments</CardTitle>
            <CardDescription>Untick a department to leave its timings as they are, then set that one on its own later.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setPickedTargets(new Set(yearWideRows.filter((r) => r.status !== "SHARED").map((r) => r.key)))}>Select All</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPickedTargets(new Set())}>Clear</Button>
            </div>
            <div className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {yearWideRows.map((r) => (
                <label key={r.key} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent">
                  <Checkbox
                    checked={pickedTargets.has(r.key)}
                    disabled={r.status === "SHARED"}
                    onCheckedChange={() => setPickedTargets((p) => { const n = new Set(p); if (!n.delete(r.key)) n.add(r.key); return n; })}
                  />
                  <span className="flex-1">{r.departmentName}</span>
                  <span className="text-xs text-muted-foreground">{r.status === "SET" ? "Set - will be replaced" : r.status === "SHARED" ? "Follows another department" : "Not Set"}</span>
                </label>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Actions */}
      <div className="flex items-center justify-end gap-3 pt-4 border-t bg-background">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          loading={isSaving}
          disabled={locked || exceedsAvailableTime || (availableMinutes !== null && availableMinutes <= 0) || (!!yearWideRows && pickedTargets.size === 0)}
          className="min-w-[120px]"
        >
          Save Timings
        </Button>
      </div>
    </form>
  );
}
