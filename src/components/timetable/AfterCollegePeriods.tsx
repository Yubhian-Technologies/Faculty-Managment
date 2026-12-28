"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { loadTimingRows, type TimingRow } from "@/components/timings/classTimingsData";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { MAX_AFTER_PERIODS, courseYearKey, courseYearSemesterKey, yearSemesterKey, type AfterTime } from "@/lib/timetable/afterCollege";

type Row = AfterTime;
type Lists = Record<string, AfterTime[]>;
type Saved = { periods: AfterTime[]; byYear: Lists; byCourseYear: Lists; bySemester: Lists; byCourseYearSemester: Lists };
const DEFAULT = "default";
const ALL_SEMESTERS = "all";
const YEAR_NAMES = ["I", "II", "III", "IV"];

const savedOf = (j: Partial<Saved>): Saved => ({
  periods: j.periods ?? [], byYear: j.byYear ?? {}, byCourseYear: j.byCourseYear ?? {},
  bySemester: j.bySemester ?? {}, byCourseYearSemester: j.byCourseYearSemester ?? {},
});

// Class Timings > After-College Hours: held after the college day, for Honors / Minors / Special Classes. One list for
// the whole college, and a year of study may have its own; within a year, a semester may have its own too. Each is
// numbered after that course-year's own last period (a day of 8 periods: Period 9; a day of 7: Period 8). For a year,
// every department follows it, or only the ticked departments get hours of their own.
export function AfterCollegePeriods() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [scope, setScope] = useState<string>(DEFAULT);
  const [semester, setSemester] = useState<string>(ALL_SEMESTERS);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [timingRows, setTimingRows] = useState<TimingRow[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  // The list shown: the first ticked department's semester hours, the year's semester hours, the department's own
  // hours, the year's, else the college's.
  const show = useCallback((data: Saved, to: string, sem: string, first?: { courseId: string; year: number }) => {
    let list: AfterTime[] | undefined;
    if (to !== DEFAULT) {
      if (sem !== ALL_SEMESTERS) {
        list = (first ? data.byCourseYearSemester[courseYearSemesterKey(first.courseId, first.year, Number(sem))] : undefined)
          ?? data.bySemester[yearSemesterKey(Number(to), Number(sem))];
      }
      list ??= (first ? data.byCourseYear[courseYearKey(first.courseId, first.year)] : undefined) ?? data.byYear[to];
    }
    setRows((list ?? data.periods).map((p) => ({ startTime: p.startTime, endTime: p.endTime })));
  }, []);

  useEffect(() => {
    void fetch("/api/college/after-college-periods")
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<Partial<Saved>>; })
      .then((j) => { const data = savedOf(j); setSaved(data); show(data, DEFAULT, ALL_SEMESTERS); })
      .catch(() => toast({ variant: "destructive", title: "Unable to load the after-college hours." }));
    // Only a department with timings of its own can have hours of its own (a shared year follows its source).
    void loadTimingRows().then((r) => setTimingRows(r.rows.filter((x) => x.status === "SET"))).catch(() => setTimingRows([]));
  }, [show]);

  if (!saved) return null;
  const yearRows = scope === DEFAULT ? [] : timingRows.filter((r) => r.year === Number(scope)).sort((a, b) => a.departmentName.localeCompare(b.departmentName));
  // The semesters this year's timings have (Class Timings > semesters).
  const semesterOptions = [...new Set(yearRows.flatMap((r) => (r.timing?.semesters ?? []).map((s) => Number(s.semester))))].filter((n) => n > 0).sort((a, b) => a - b);
  const sem = semester !== ALL_SEMESTERS && semesterOptions.includes(Number(semester)) ? Number(semester) : null;
  const allTicked = yearRows.length > 0 && yearRows.every((r) => ticked.has(r.courseId));
  const someTicked = yearRows.some((r) => ticked.has(r.courseId));
  const ownKey = (r: TimingRow) => sem != null ? courseYearSemesterKey(r.courseId, r.year, sem) : courseYearKey(r.courseId, r.year);
  const ownLists = sem != null ? saved.byCourseYearSemester : saved.byCourseYear;
  const scopeHasOwn = sem != null ? !!saved.bySemester[yearSemesterKey(Number(scope), sem)] : !!saved.byYear[scope];
  const hasOwn = scope !== DEFAULT && (allTicked ? scopeHasOwn || yearRows.some((r) => !!ownLists[ownKey(r)]) : yearRows.some((r) => ticked.has(r.courseId) && !!ownLists[ownKey(r)]));
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));
  const firstOf = (list: TimingRow[]) => (list[0] ? { courseId: list[0].courseId, year: list[0].year } : undefined);
  const pick = (to: string) => {
    setScope(to);
    setSemester(ALL_SEMESTERS);
    const list = to === DEFAULT ? [] : timingRows.filter((r) => r.year === Number(to));
    setTicked(new Set(list.map((r) => r.courseId))); // every department, until some are unticked
    show(saved, to, ALL_SEMESTERS, firstOf(list));
  };
  const pickSemester = (to: string) => {
    setSemester(to);
    show(saved, scope, to, firstOf(yearRows.filter((r) => ticked.has(r.courseId))));
  };
  const tick = (courseId: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(courseId); else next.delete(courseId);
    setTicked(next);
  };

  async function save(periods: Row[] | null) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/after-college-periods", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: scope === DEFAULT ? null : Number(scope),
          ...(sem != null ? { semester: sem } : {}),
          ...(scope !== DEFAULT && yearRows.length > 0 && !allTicked ? { courseIds: yearRows.filter((r) => ticked.has(r.courseId)).map((r) => r.courseId) } : {}),
          periods,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as Partial<Saved> & { error?: string };
      if (!res.ok || !j.periods || !j.byYear || !j.byCourseYear) { toast({ variant: "destructive", title: j.error ?? "Unable to save the after-college hours." }); return; }
      const next = savedOf(j);
      setSaved(next);
      show(next, scope, sem != null ? String(sem) : ALL_SEMESTERS, firstOf(yearRows.filter((r) => ticked.has(r.courseId))));
      toast({ variant: "success", title: periods === null ? (sem != null ? "The year's hours now apply to this semester." : "The default hours now apply.") : "After-college hours saved." });
    } finally { setBusy(false); }
  }

  return (
    <Card><CardContent className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold">After-College Hours</p>
        <p className="text-xs text-muted-foreground">
          For Honors/Minors/Special Classes. Each period is numbered after that year&apos;s last class period, so a year with 8 periods has Period 9 next.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="w-full max-w-xs space-y-1">
          <Label htmlFor="after-scope" className="text-xs text-muted-foreground">Applies To</Label>
          <Select value={scope} onValueChange={(v) => { if (!busy) pick(v); }}>
            <SelectTrigger id="after-scope" aria-label="Applies To"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>All Years (College Default)</SelectItem>
              {YEAR_NAMES.map((n, i) => <SelectItem key={n} value={String(i + 1)}>{n} Year{saved.byYear[String(i + 1)] ? " (own hours)" : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {scope !== DEFAULT && semesterOptions.length > 0 && (
          <div className="w-full max-w-xs space-y-1">
            <Label htmlFor="after-semester" className="text-xs text-muted-foreground">Semester</Label>
            <Select value={sem != null ? String(sem) : ALL_SEMESTERS} onValueChange={(v) => { if (!busy) pickSemester(v); }}>
              <SelectTrigger id="after-semester" aria-label="Semester"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SEMESTERS}>All Semesters</SelectItem>
                {semesterOptions.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Semester {n}{saved.bySemester[yearSemesterKey(Number(scope), n)] || yearRows.some((r) => !!saved.byCourseYearSemester[courseYearSemesterKey(r.courseId, r.year, n)]) ? " (own hours)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {scope !== DEFAULT && !hasOwn && (
        <p className="text-xs text-muted-foreground">
          {sem != null
            ? `Semester ${sem} follows the year's hours. Changing the times below gives this semester hours of its own.`
            : "This year follows the college default. Changing the times below gives it hours of its own."}
        </p>
      )}
      {scope !== DEFAULT && sem == null && semesterOptions.length > 0 && (
        <p className="text-xs text-muted-foreground">These hours apply to every semester without hours of its own. Pick a semester to set different hours for it.</p>
      )}
      {yearRows.length > 0 && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Departments ({yearRows.filter((r) => ticked.has(r.courseId)).length} of {yearRows.length} selected)</p>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={allTicked} onClick={() => setTicked(new Set(yearRows.map((r) => r.courseId)))}>Select All</Button>
              <Button size="sm" variant="ghost" disabled={!someTicked} onClick={() => setTicked(new Set())}>Clear</Button>
            </div>
          </div>
          <div className="grid gap-1 sm:grid-cols-2">
            {yearRows.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-sm">
                <Checkbox checked={ticked.has(r.courseId)} onCheckedChange={(v) => tick(r.courseId, v === true)} />
                <span>{r.departmentName}{ownLists[ownKey(r)] ? " (own hours)" : ""}</span>
              </label>
            ))}
          </div>
          {!allTicked && <p className="text-xs text-muted-foreground">Only the ticked departments get these hours. The others keep what they have.</p>}
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-sm">After-College {i + 1}</span>
          <Input type="time" aria-label="Start Time" className="w-32" value={r.startTime} onChange={(e) => set(i, { startTime: e.target.value })} />
          <Input type="time" aria-label="End Time" className="w-32" value={r.endTime} onChange={(e) => set(i, { endTime: e.target.value })} />
          <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, at) => at !== i))}>Remove</Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={rows.length >= MAX_AFTER_PERIODS} onClick={() => setRows([...rows, { startTime: "", endTime: "" }])}>Add Period</Button>
        <Button size="sm" disabled={busy || (scope !== DEFAULT && yearRows.length > 0 && !someTicked)} onClick={() => void save(rows)}>Save</Button>
        {hasOwn && (scope === DEFAULT || someTicked || yearRows.length === 0) && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(null)}>{sem != null ? "Use Year Hours" : "Use College Default"}</Button>
        )}
      </div>
    </CardContent></Card>
  );
}
