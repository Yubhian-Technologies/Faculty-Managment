"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, CalendarDays, Clock, Download, FlaskConical, LayoutGrid } from "lucide-react";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { toast } from "@/hooks/useToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import { labsApi, type LabScheduleResponse, type LabScheduleRow, type PeriodBandDto } from "@/components/labs/labsApi";
import {
  departmentsOf, entriesInBand, freeLabsInBand, freeRightNow, isClashCell, labsForDepartment, labTitle, nowInIst, staffLine, tintFor, unplacedEntries, utilisation,
} from "@/components/labs/labScheduleModel";
import { cn } from "@/lib/utils";

// The weekly lab view, read-only, for every role: which lab is booked for what, which are free, and where two
// sections want the same lab at once. It reads ONE endpoint (/api/college/labs/schedule) and filters on the client,
// so switching department / lab / view never goes back to the server.

const ALL = "__all__";

const fmt = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

interface Props {
  /** Start on this department's labs (the HOD's own page passes theirs). */
  initialDepartment?: string;
  /** Shown when there are no labs yet - e.g. the HOD's "Add a lab" prompt. */
  emptyHint?: ReactNode;
  /** Only the labs that name the signed-in Supporting Staff member. */
  mine?: boolean;
}

export function LabScheduleView({ initialDepartment = "", emptyHint, mine = false }: Props) {
  const { collegeInfo } = useCollegeInfo();
  const [exporting, setExporting] = useState(false);
  const [data, setData] = useState<LabScheduleResponse | null>(null);
  const [error, setError] = useState("");
  const [department, setDepartment] = useState(initialDepartment);
  const [labId, setLabId] = useState("");
  const [view, setView] = useState<"week" | "free">("week");
  // Refreshed each minute so "free right now" stays true while the page is open.
  const [now, setNow] = useState(() => nowInIst());
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError("");
    labsApi.schedule({ mine }).then((r) => { if (!cancelled) setData(r); }).catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [reloadKey, mine]);

  useEffect(() => {
    const t = setInterval(() => setNow(nowInIst()), 60_000);
    return () => clearInterval(t);
  }, []);

  const departments = useMemo(() => (data ? departmentsOf(data.labs) : []), [data]);
  const inDepartment = useMemo(() => (data ? labsForDepartment(data.labs, department) : []), [data, department]);
  const rows = useMemo(() => (labId ? inDepartment.filter((r) => r.lab.id === labId) : inDepartment), [inDepartment, labId]);

  if (error) {
    return (
      <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-4" role="alert">
        <p className="text-sm text-destructive">{error}</p>
        <Button size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-muted-foreground" role="status">Loading lab schedule...</p>;
  if (data.labs.length === 0) {
    return (
      <div className="rounded-md border border-dashed p-8 text-center">
        <FlaskConical className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
        <p className="text-sm font-medium">{mine ? "No labs are assigned to you." : "No labs have been set up yet."}</p>
        <div className="mt-1 text-sm text-muted-foreground">{emptyHint ?? "Labs appear here once the HOD adds them."}</div>
      </div>
    );
  }

  const days = data.workingDays;
  const freeNow = freeRightNow(inDepartment, now);
  const teachingToday = now.day !== null && days.includes(now.day);

  // Downloads the labs on screen: pick one in the Lab filter to get only that one.
  async function download(kind: "pdf" | "xlsx") {
    if (!data) return;
    setExporting(true);
    try {
      const exporter = await import("@/components/labs/labExport");
      const run = kind === "pdf" ? exporter.downloadLabPdf : exporter.downloadLabXlsx;
      await run(rows, data.bands, days, collegeInfo ?? undefined);
    } catch (e) {
      console.error("[lab-timetable export]", e);
      toast({ variant: "destructive", title: "Unable to download the lab timetable.", description: "Try again." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3">
        {!mine && <div className="min-w-48 space-y-1">
          <Label className="text-xs">Department</Label>
          <Select value={department || ALL} onValueChange={(v) => { setDepartment(v === ALL ? "" : v); setLabId(""); }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Departments</SelectItem>
              {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>}
        <div className="min-w-48 space-y-1">
          <Label className="text-xs">Lab</Label>
          <Select value={labId || ALL} onValueChange={(v) => setLabId(v === ALL ? "" : v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All labs ({inDepartment.length})</SelectItem>
              {inDepartment.map((r) => <SelectItem key={r.lab.id} value={r.lab.id}>{labTitle(r)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="ml-auto flex gap-1" role="tablist" aria-label="Lab view">
          <Button size="sm" role="tab" aria-selected={view === "week"} variant={view === "week" ? "default" : "outline"} onClick={() => setView("week")}>
            <LayoutGrid className="h-4 w-4" />Weekly grid
          </Button>
          <Button size="sm" role="tab" aria-selected={view === "free"} variant={view === "free" ? "default" : "outline"} onClick={() => setView("free")}>
            <CalendarDays className="h-4 w-4" />Free slots
          </Button>
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={exporting || rows.length === 0 || data.bands.length === 0} onClick={() => void download("pdf")}>
            <Download className="h-4 w-4" />PDF
          </Button>
          <Button size="sm" variant="outline" disabled={exporting || rows.length === 0 || data.bands.length === 0} onClick={() => void download("xlsx")}>
            <Download className="h-4 w-4" />Excel
          </Button>
        </div>
      </div>

      {/* Free right now */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 py-3">
          <span className="flex items-center gap-1.5 text-sm font-medium"><Clock className="h-4 w-4 text-muted-foreground" />Free right now</span>
          <span className="text-xs text-muted-foreground">
            {now.day ? `${DAY_LABELS[now.day]}, ${fmt(now.minutes)}` : `Sunday, ${fmt(now.minutes)}`}
          </span>
          {!teachingToday ? (
            <span className="text-sm text-muted-foreground">No classes today - every lab is free.</span>
          ) : freeNow.length === 0 ? (
            <span className="text-sm text-muted-foreground">Every lab is in use at this time.</span>
          ) : (
            freeNow.map((r) => <Badge key={r.lab.id} variant="approved">{labTitle(r)}</Badge>)
          )}
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No labs match this filter.</p>
      ) : view === "week" ? (
        <div className="space-y-4">
          {rows.map((r) => <LabWeekCard key={r.lab.id} row={r} bands={data.bands} days={days} />)}
          <Legend />
        </div>
      ) : (
        <FreeSlotsTable rows={rows} bands={data.bands} days={days} today={teachingToday ? now.day : null} />
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-green-200 bg-green-50" />Free</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-sky-200 bg-sky-100" />Booked (each section has its own colour)</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-red-300 bg-red-100" />Clash: two sections hold the lab at once</span>
    </div>
  );
}

function LabWeekCard({ row, bands, days }: { row: LabScheduleRow; bands: PeriodBandDto[]; days: DayOfWeek[] }) {
  const use = utilisation(row, bands, days);
  const unplaced = unplacedEntries(row.entries);
  const staff = staffLine(row);
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base"><FlaskConical className="h-4 w-4 text-muted-foreground" />{labTitle(row)}</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {row.lab.department}{row.lab.sharedWith.length > 0 ? ` · shared with ${row.lab.sharedWith.join(", ")}` : ""}
            </p>
            {staff && <p className="mt-0.5 text-xs text-muted-foreground">{staff}</p>}
          </div>
          <div className="flex items-center gap-2">
            {row.clashes.length > 0 && <Badge variant="rejected"><AlertTriangle className="mr-1 h-3 w-3" />{row.clashes.length} clash{row.clashes.length === 1 ? "" : "es"}</Badge>}
            <Badge variant="secondary">{use.booked} of {use.total} periods booked ({use.percent}%)</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {bands.length === 0 ? (
          <p className="text-sm text-muted-foreground">No period timings are set up yet, so the week cannot be drawn.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-175 border-separate border-spacing-1 text-xs">
              <caption className="sr-only">Weekly bookings of {labTitle(row)}</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-20 p-1 text-left font-medium text-muted-foreground">Day</th>
                  {bands.map((b) => <th key={b.label} scope="col" className="p-1 text-center font-medium text-muted-foreground">{b.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {days.map((day) => (
                  <tr key={day}>
                    <th scope="row" className="p-1 text-left font-medium">{DAY_LABELS[day]}</th>
                    {bands.map((b) => {
                      const cell = entriesInBand(row.entries, day, b);
                      if (cell.length === 0) {
                        return <td key={b.label} className="rounded border border-green-200 bg-green-50 p-1 text-center text-green-700">Free</td>;
                      }
                      const clash = isClashCell(cell);
                      return (
                        <td key={b.label} className={cn("rounded border p-1 align-top", clash ? "border-red-300 bg-red-100 text-red-900" : tintFor(cell[0].sectionId))}>
                          {cell.map((e) => (
                            <div key={e.slotId} className="leading-tight">
                              <p className="font-semibold">{e.sectionName}</p>
                              <p className="line-clamp-2">{e.subjectName}</p>
                              <p className="opacity-80">{e.facultyName}{e.labBatch ? ` · ${e.labBatch}` : ""}</p>
                            </div>
                          ))}
                          {clash && <p className="mt-0.5 flex items-center gap-1 font-semibold"><AlertTriangle className="h-3 w-3" />Clash</p>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {unplaced.length > 0 && (
          <p className="mt-2 text-xs text-amber-800">
            {unplaced.length} period{unplaced.length === 1 ? " is" : "s are"} booked in this lab but {unplaced.length === 1 ? "its" : "their"} course year has no period timing, so {unplaced.length === 1 ? "it" : "they"} cannot be placed on the grid:{" "}
            {unplaced.map((e) => `${e.sectionName} ${DAY_LABELS[e.day as DayOfWeek] ?? e.day} period ${e.periodNumber}`).join("; ")}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function FreeSlotsTable({ rows, bands, days, today }: { rows: LabScheduleRow[]; bands: PeriodBandDto[]; days: DayOfWeek[]; today: DayOfWeek | null }) {
  const [day, setDay] = useState<DayOfWeek>(today ?? days[0]);
  if (bands.length === 0) return <p className="text-sm text-muted-foreground">No period timings are set up yet, so free slots cannot be worked out.</p>;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Which labs are free</CardTitle>
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Day">
          {days.map((d) => (
            <Button key={d} size="sm" role="tab" aria-selected={d === day} variant={d === day ? "default" : "outline"} onClick={() => setDay(d)}>
              {DAY_LABELS[d]}{d === today ? " (today)" : ""}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-120 text-sm">
          <caption className="sr-only">Free labs on {DAY_LABELS[day]}</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="w-32 py-2 pr-3 font-medium">Time</th>
              <th scope="col" className="py-2 font-medium">Free labs</th>
            </tr>
          </thead>
          <tbody>
            {bands.map((b) => {
              const free = freeLabsInBand(rows, day, b);
              return (
                <tr key={b.label} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">{b.label}</th>
                  <td className="py-2">
                    {free.length === 0 ? <span className="text-muted-foreground">None free</span> : (
                      <div className="flex flex-wrap gap-1.5">
                        {free.map((r) => <Badge key={r.lab.id} variant="approved">{labTitle(r)}</Badge>)}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
