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

const ALL = "__ALL__";
const FILTER_KEYS = ["dept", "course", "year", "status", "q"] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;
const NO_FILTERS: Filters = { dept: ALL, course: ALL, year: ALL, status: ALL, q: "" };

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
  const visible = rows.filter((r) =>
    (applied.dept === ALL || r.departmentId === applied.dept) &&
    (applied.course === ALL || r.courseName === applied.course) &&
    (applied.year === ALL || String(r.year) === applied.year) &&
    (applied.status === ALL || r.status === applied.status) &&
    (!needle || `${r.departmentName} ${r.label}`.toLowerCase().includes(needle)));
  const done = visible.filter((r) => r.status !== "NOT_SET").length;
  // Rows arrive sorted by department, so each group keeps that order.
  const groups = [...new Set(visible.map((r) => r.departmentId))].map((id) => visible.filter((r) => r.departmentId === id));

  return (
    <div className="space-y-6">
      <PageHeader title="Class Timings" description="College hours, periods and breaks for each department and year." />

      <div className="flex gap-1 border-b" role="tablist" aria-label="Class timing sections">
        {([["class", "Class Timings"], ["after", "After-College Periods"]] as const).map(([key, label]) => (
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
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
                <Filter label="Department" value={draft.dept} onChange={set("dept")} all="All Departments" options={departments} />
                <Filter label="Course" value={draft.course} onChange={set("course")} all="All Courses" options={courses} />
                <Filter label="Year" value={draft.year} onChange={set("year")} all="All Years" options={years} />
                <Filter label="Status" value={draft.status} onChange={set("status")} all="All Statuses" options={[["SET", "Set"], ["SHARED", "Shared"], ["NOT_SET", "Not Set"]]} />
                <div className="space-y-2">
                  <Label htmlFor="timing-search">Search</Label>
                  <Input id="timing-search" value={draft.q} onChange={(e) => set("q")(e.target.value)} placeholder="Department or year" />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  {data && <><span className="font-medium text-foreground tabular-nums">{done} of {visible.length}</span> years shown have timings set.</>}
                </p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => apply(NO_FILTERS)}>Reset</Button>
                  <Button type="submit" loading={loadingData}>Load</Button>
                </div>
              </div>
            </form>
          </Card>

          {!data ? (
            [1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl border bg-muted/30" />)
          ) : groups.length === 0 ? (
            <Card className="p-6 text-center text-sm text-muted-foreground">
              {rows.length === 0 ? "No years to set. Assign years to a department first." : "No years match these filters. Press Reset to see all."}
            </Card>
          ) : (
            groups.map((group) => {
              const setCount = group.filter((r) => r.status !== "NOT_SET").length;
              return (
                <Card key={group[0].departmentId} className="overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-4 py-3">
                    <h2 className="text-base font-medium">{group[0].departmentName}</h2>
                    <Badge variant={setCount === group.length ? "completed" : "pending"}>{setCount} of {group.length} Set</Badge>
                  </div>
                  <div className="divide-y">
                    {group.map((r) => (
                      <div key={r.key} className="grid grid-cols-2 items-center gap-2 px-4 py-3 text-sm lg:grid-cols-[1fr_1.5fr_1fr_1.5fr_2fr_auto] lg:gap-4">
                        <span className="font-medium">{r.label}</span>
                        <span className="tabular-nums">{r.timing ? `${formatTime12h(r.timing.collegeStartTime)} - ${formatTime12h(r.timing.collegeEndTime)}` : "-"}</span>
                        <span className="tabular-nums">{r.timing ? `${r.timing.numberOfPeriods} × ${r.timing.periodDurationMinutes} min` : "-"}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {r.timing?.lunchBreak?.durationMinutes ? `Lunch ${r.timing.lunchBreak.durationMinutes} min after period ${r.timing.lunchBreak.afterPeriod}` : "No lunch break"}
                        </span>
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
