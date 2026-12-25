"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Copy, Pencil, Plus } from "lucide-react";
import { AfterCollegePeriodsCard } from "@/components/timetable/AfterCollegePeriodsCard";
import { CopyTimingsDialog } from "@/components/timings/CopyTimingsDialog";
import { loadTimingRows, type TimingRow } from "@/components/timings/classTimingsData";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatTime12h } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";

const ALL = "__ALL__";
const FILTER_KEYS = ["dept", "course", "year", "sem", "status", "q"] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;
const NO_FILTERS: Filters = { dept: ALL, course: ALL, year: ALL, sem: ALL, status: ALL, q: "" };

// A year's timings are saved once for the year; each of its semesters is listed so one can be looked at on its own.
type TimingLine = { row: TimingRow; semester: number | null; position: number | null };
const positionOf = (n: number) => ((n - 1) % 2) + 1;
const breaksText = (t: TimingRow["timing"]) =>
  t?.shortBreaks?.length ? t.shortBreaks.map((b) => `${b.durationMinutes} min after period ${b.afterPeriod}`).join(", ") : "None";
const lunchText = (t: TimingRow["timing"]) =>
  t?.lunchBreak?.durationMinutes ? `${t.lunchBreak.durationMinutes} min after period ${t.lunchBreak.afterPeriod}` : "None";

function Filter({ label, value, onChange, all, options }: { label: string; value: string; onChange: (v: string) => void; all: string; options: [string, string][] }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{all}</SelectItem>
          {options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

// College Office's screen for the college day of each course-year (the Principal sets the same under Departments).
export default function CollegeOfficeTimingsPage() {
  return (
    <Suspense>
      <ClassTimings />
    </Suspense>
  );
}

function ClassTimings() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab") === "after" ? "after" : "class";
  // The filters in use are the ones in the address; the boxes hold a draft until Load is pressed.
  const applied = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? NO_FILTERS[k]])) as Filters;
  const [draft, setDraft] = useState<Filters>(applied);
  const [loadingData, setLoadingData] = useState(true);

  const [data, setData] = useState<{ rows: TimingRow[]; withoutYears: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [copying, setCopying] = useState<TimingRow | null>(null);

  const load = useCallback(() => {
    loadTimingRows().then(setData).catch(() => setFailed(true)).finally(() => setLoadingData(false));
  }, []);
  useEffect(load, [load]);

  // The tab and filters live in the address, so they are still there after editing a year.
  const replaceParams = (next: URLSearchParams) => router.replace(`${pathname}?${next}`, { scroll: false });
  const showTab = (key: "class" | "after") => {
    const next = new URLSearchParams(params);
    if (key === "after") next.set("tab", key);
    else next.delete("tab");
    replaceParams(next);
  };
  const reload = () => { setFailed(false); setLoadingData(true); load(); };
  const apply = (filters: Filters) => {
    setDraft(filters);
    const next = new URLSearchParams();
    for (const k of FILTER_KEYS) if (filters[k] !== NO_FILTERS[k]) next.set(k, filters[k]);
    replaceParams(next);
    reload();
  };
  const set = (key: keyof Filters) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const edit = (r: TimingRow) => router.push(`${pathname}/${r.departmentId}/${r.courseId}/${r.year}/edit?${params}`);

  const rows = data?.rows ?? [];
  const departments = [...new Map(rows.map((r) => [r.departmentId, r.departmentName]))];
  const courses = [...new Set(rows.map((r) => r.courseName))].sort().map((c): [string, string] => [c, c]);
  const years = [...new Set(rows.map((r) => r.year))].sort().map((y): [string, string] => [String(y), `Year ${y}`]);
  const needle = applied.q.trim().toLowerCase();
  const semesterOptions = [...new Set(rows.flatMap((r) => (r.timing?.semesters ?? []).map((x) => positionOf(x.semester))))].sort().map((p): [string, string] => [String(p), `Semester ${p}`]);
  const lines: TimingLine[] = rows
    .filter((r) =>
      (applied.dept === ALL || r.departmentId === applied.dept) &&
      (applied.course === ALL || r.courseName === applied.course) &&
      (applied.year === ALL || String(r.year) === applied.year) &&
      (applied.status === ALL || r.status === applied.status) &&
      (!needle || `${r.departmentName} ${r.label}`.toLowerCase().includes(needle)))
    .flatMap((r): TimingLine[] => {
      const sems = (r.timing?.semesters ?? []).slice().sort((a, b) => a.semester - b.semester);
      const all: TimingLine[] = sems.length ? sems.map((x) => ({ row: r, semester: x.semester, position: positionOf(x.semester) })) : [{ row: r, semester: null, position: null }];
      return applied.sem === ALL ? all : all.filter((l) => String(l.position) === applied.sem);
    });
  // One card per course year across departments, to set the same hours for every department at once.
  const yearGroups = [...new Map(rows.map((r) => [`${r.courseName}|${r.year}`, r.courseName])).entries()]
    .map(([key, courseName]) => {
      const year = Number(key.split("|").pop());
      const list = rows.filter((r) => r.courseName === courseName && r.year === year);
      return { key, courseName, year, label: list[0].label, total: list.length, set: list.filter((r) => r.status !== "NOT_SET").length };
    })
    .sort((a, b) => a.courseName.localeCompare(b.courseName) || a.year - b.year);
  const done = lines.filter((l) => l.row.status !== "NOT_SET").length;
  // Rows arrive sorted by department, so each group keeps that order.
  const groups = [...new Set(lines.map((l) => l.row.departmentId))].map((id) => lines.filter((l) => l.row.departmentId === id));

  return (
    <div className="space-y-6">
      <PageHeader title="Class Timings" description="Year Wise Class Timings with Lunch and Short Breaks" />

      <div className="flex gap-1 border-b" role="tablist" aria-label="Class timing sections">
        {([["class", "Class Timings"], ["after", "After-College Hours"]] as const).map(([key, label]) => (
          <button
            key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => showTab(key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "after" ? (
        <AfterCollegePeriodsCard />
      ) : failed ? (
        <div className="space-y-3 rounded-xl border p-6 text-center">
          <p className="text-sm text-destructive">Unable to load the class timings.</p>
          <Button variant="outline" onClick={reload}>Try Again</Button>
        </div>
      ) : (
        <>
          <Card className="p-4">
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); apply(draft); }}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
                <Filter label="Department" value={draft.dept} onChange={set("dept")} all="All Departments" options={departments} />
                <Filter label="Course" value={draft.course} onChange={set("course")} all="All Courses" options={courses} />
                <Filter label="Year" value={draft.year} onChange={set("year")} all="All Years" options={years} />
                <Filter label="Semester" value={draft.sem} onChange={set("sem")} all="All Semesters" options={semesterOptions} />
                <Filter label="Status" value={draft.status} onChange={set("status")} all="All Statuses" options={[["SET", "Set"], ["SHARED", "Shared"], ["NOT_SET", "Not Set"]]} />
                <div className="space-y-2">
                  <Label htmlFor="timing-search">Search</Label>
                  <Input id="timing-search" value={draft.q} onChange={(e) => set("q")(e.target.value)} placeholder="Department or year" />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  {data && <><span className="font-medium text-foreground tabular-nums">{done} of {lines.length}</span> rows shown have timings set.</>}
                </p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => apply(NO_FILTERS)}>Reset</Button>
                  <Button type="submit" loading={loadingData}>Load</Button>
                </div>
              </div>
            </form>
          </Card>

          {yearGroups.length > 0 && (
            <Card className="space-y-3 p-4">
              <div>
                <h2 className="text-base font-medium">Set For A Whole Year</h2>
                <p className="text-sm text-muted-foreground">Enter the hours once and choose the departments they apply to. A department can still be changed on its own below.</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {yearGroups.map((g) => (
                  <div key={g.key} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{g.label}</p>
                      <p className="text-xs text-muted-foreground">{g.set} of {g.total} departments set</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => router.push(`${pathname}/year/${g.year}/edit?${new URLSearchParams({ course: g.courseName })}`)}>
                      <Plus className="size-4" />Set
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {!data ? (
            [1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl border bg-muted/30" />)
          ) : groups.length === 0 ? (
            <Card className="p-6 text-center text-sm text-muted-foreground">
              {rows.length === 0 ? "No years to set. Assign years to a department first." : "No years match these filters. Press Reset to see all."}
            </Card>
          ) : (
            groups.map((group) => {
              const years = [...new Map(group.map((l) => [l.row.key, l.row])).values()];
              const setCount = years.filter((r) => r.status !== "NOT_SET").length;
              const COLS = "grid grid-cols-2 items-center gap-2 px-4 py-3 text-sm lg:grid-cols-[1.2fr_0.6fr_1.5fr_1fr_0.9fr_1.6fr_1.4fr_1fr_auto] lg:gap-4";
              return (
                <Card key={group[0].row.departmentId} className="overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-4 py-3">
                    <h2 className="text-base font-medium">{group[0].row.departmentName}</h2>
                    <Badge variant={setCount === years.length ? "completed" : "pending"}>{setCount} of {years.length} Set</Badge>
                  </div>
                  <div className={`${COLS} hidden border-b bg-muted/20 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground lg:grid`}>
                    <span>Year</span><span>Sem</span><span>From - To</span><span>Period Duration</span><span>No. of Periods</span><span>Short Break</span><span>Lunch Break</span><span>Status</span><span className="lg:w-48" />
                  </div>
                  <div className="divide-y">
                    {group.map(({ row: r, semester }) => (
                      <div key={`${r.key}-${semester ?? "all"}`} className={COLS}>
                        <span className="font-medium">{r.label}</span>
                        <span className="tabular-nums">{semester ? semLabel(semester, r.year) : "-"}</span>
                        <span className="tabular-nums">{r.timing ? `${formatTime12h(r.timing.collegeStartTime)} - ${formatTime12h(r.timing.collegeEndTime)}` : "-"}</span>
                        <span className="tabular-nums">{r.timing ? `${r.timing.periodDurationMinutes} min` : "-"}</span>
                        <span className="tabular-nums">{r.timing ? r.timing.numberOfPeriods : "-"}</span>
                        <span className="text-muted-foreground">{r.timing ? breaksText(r.timing) : "-"}</span>
                        <span className="text-muted-foreground">{r.timing ? lunchText(r.timing) : "-"}</span>
                        <span className="flex flex-wrap items-center gap-2">
                          {r.status === "SET" ? <Badge variant="completed">Set</Badge> : r.status === "SHARED" ? <Badge variant="in_progress">Shared</Badge> : <Badge variant="pending">Not Set</Badge>}
                          {r.sharedFrom && <span className="text-xs text-muted-foreground">from {r.sharedFrom}</span>}
                        </span>
                        <div className="flex justify-end gap-2 lg:w-48">
                          <Button size="sm" variant={r.status === "NOT_SET" ? "default" : "outline"} onClick={() => edit(r)}>
                            {r.status === "NOT_SET" ? <Plus className="size-4" /> : <Pencil className="size-4" />}
                            {r.status === "NOT_SET" ? "Set" : "Edit"}
                          </Button>
                          {r.timing && (
                            <Button size="sm" variant="ghost" aria-label={`Copy the timings of ${r.departmentName} ${r.label}`} onClick={() => setCopying(r)}>
                              <Copy className="size-4" />Copy
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })
          )}
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Shared</span> means the year has no timings of its own and follows the department named beside it.
            {!!data?.withoutYears.length && ` Not listed, because no years are assigned: ${data.withoutYears.join(", ")}.`}
          </p>
        </>
      )}

      {copying && <CopyTimingsDialog source={copying} rows={rows} onClose={() => setCopying(null)} onCopied={() => { setCopying(null); reload(); }} />}
    </div>
  );
}
