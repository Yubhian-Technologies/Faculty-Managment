"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Copy, Pencil, Plus } from "lucide-react";
import { AfterCollegePeriods } from "@/components/timetable/AfterCollegePeriods";
import { CopyTimingsDialog } from "@/components/timings/CopyTimingsDialog";
import { loadTimingRows, type TimingRow } from "@/components/timings/classTimingsData";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatTime12h } from "@/lib/utils";

const ALL = "__ALL__";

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
  const dept = params.get("dept") ?? ALL;
  const show = params.get("show") === "notset" ? "notset" : ALL;

  const [data, setData] = useState<{ rows: TimingRow[]; withoutYears: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [copying, setCopying] = useState<TimingRow | null>(null);

  const load = useCallback(() => {
    loadTimingRows().then(setData).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  // The tab and filters live in the address, so they are still there after editing a year.
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value === ALL) next.delete(key);
    else next.set(key, value);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  const edit = (r: TimingRow) => router.push(`${pathname}/${r.departmentId}/${r.courseId}/${r.year}/edit?${params}`);

  const rows = data?.rows ?? [];
  const departments = [...new Map(rows.map((r) => [r.departmentId, r.departmentName]))];
  const inDept = rows.filter((r) => dept === ALL || r.departmentId === dept);
  const visible = inDept.filter((r) => show === ALL || r.status === "NOT_SET");
  const done = inDept.filter((r) => r.status !== "NOT_SET").length;

  const columns: Column<TimingRow>[] = [
    { key: "departmentName", header: "Department" },
    { key: "label", header: "Year" },
    {
      key: "hours", header: "College Hours",
      render: (r) => r.timing ? <span className="tabular-nums">{formatTime12h(r.timing.collegeStartTime)} - {formatTime12h(r.timing.collegeEndTime)}</span> : "-",
    },
    { key: "periods", header: "Periods", render: (r) => r.timing ? <span className="tabular-nums">{r.timing.numberOfPeriods} × {r.timing.periodDurationMinutes} min</span> : "-" },
    {
      key: "lunch", header: "Lunch", hideOnMobile: true,
      render: (r) => r.timing?.lunchBreak?.durationMinutes ? <span className="tabular-nums">{r.timing.lunchBreak.durationMinutes} min after period {r.timing.lunchBreak.afterPeriod}</span> : "-",
    },
    {
      key: "status", header: "Status",
      render: (r) => r.status === "SET" ? <Badge variant="completed">Set</Badge> : r.status === "SHARED" ? <Badge variant="in_progress">Shared</Badge> : <Badge variant="pending">Not Set</Badge>,
    },
    {
      key: "actions", header: "", excludeFromCsv: true,
      render: (r) => (
        <div className="flex justify-end gap-2">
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
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Class Timings" description="College hours, periods and breaks for each department and year." />

      <div className="flex gap-1 border-b" role="tablist" aria-label="Class timing sections">
        {([["class", "Class Timings"], ["after", "After-College Periods"]] as const).map(([key, label]) => (
          <button
            key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setParam("tab", key === "after" ? key : ALL)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "after" ? (
        <AfterCollegePeriods />
      ) : failed ? (
        <div className="space-y-3 rounded-xl border p-6 text-center">
          <p className="text-sm text-destructive">Unable to load the class timings.</p>
          <Button variant="outline" onClick={() => { setFailed(false); load(); }}>Try Again</Button>
        </div>
      ) : (
        <>
          {data && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground tabular-nums">{done} of {inDept.length}</span> years have timings set.</p>}
          <DataTable
            data={visible}
            columns={columns}
            isLoading={!data}
            keyExtractor={(r) => r.key}
            searchKeys={["departmentName", "label"]}
            searchPlaceholder="Search department or year..."
            emptyTitle={show === ALL ? "No years to set" : "All years have timings"}
            emptyDescription={show === ALL ? "Assign years to a department first." : "Choose All Years to see them."}
            filterComponent={
              <div className="flex flex-wrap gap-2">
                <Select value={dept} onValueChange={(v) => setParam("dept", v)}>
                  <SelectTrigger className="w-56" aria-label="Department"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All Departments</SelectItem>
                    {departments.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={show} onValueChange={(v) => setParam("show", v)}>
                  <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All Years</SelectItem>
                    <SelectItem value="notset">Not Set Only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            }
          />
          {!!data?.withoutYears.length && (
            <p className="text-xs text-muted-foreground">Not listed, because no years are assigned: {data.withoutYears.join(", ")}.</p>
          )}
        </>
      )}

      {copying && <CopyTimingsDialog source={copying} rows={rows} onClose={() => setCopying(null)} onCopied={() => { setCopying(null); load(); }} />}
    </div>
  );
}
