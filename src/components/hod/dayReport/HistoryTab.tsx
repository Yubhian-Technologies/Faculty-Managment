"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { fmtPct, getJson, Kpi, Panel, SHORT } from "@/components/dashboard/DashboardParts";
import { BookOpenCheck, CalendarOff, ArrowLeftRight, Clock, UserCheck } from "lucide-react";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { MAX_HISTORY_DAYS, type HistoryDay, type HistoryFaculty } from "@/lib/dashboard/hodDayReport";
import { cn, dmy } from "@/lib/utils";

// HOD > Day Report > History (GET /api/college/hod/day-report/history): a range of up to 31 days - one row per day
// (choose a day to open it), per faculty and per section, worked out from the same day as the Day tab.

interface HistoryData {
  from: string; to: string; days: HistoryDay[]; faculty: HistoryFaculty[];
  totals: { classDays: number; due: number; posted: number; notPosted: number; pct: number | null; leaveDays: number; adjustments: number; coverMissing: number; late: number; offline: number };
  sections: { label: string; department: string; strength: number; classes: number; pct: number | null; below: number }[];
}
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });

export function HistoryTab({ today, onOpenDay, api = "/api/college/hod/day-report", filterQs = "" }: { today: string; onOpenDay: (date: string) => void; api?: string; filterQs?: string }) {
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const [draft, setDraft] = useState(range);
  const [preset, setPreset] = useState<"7" | "month" | "custom">("7");
  const q = useQuery({
    queryKey: ["dayreport", "history", api, filterQs, range.from, range.to],
    staleTime: 10 * 60_000,
    queryFn: () => getJson<HistoryData>(`${api}/history?from=${range.from}&to=${range.to}${filterQs ? `&${filterQs}` : ""}`),
  });
  const d = q.data;
  const [sortF, setSortF] = useState<keyof HistoryFaculty>("notPosted");

  function pick(p: "7" | "month" | "custom") {
    setPreset(p);
    if (p === "7") setRange({ from: addDays(today, -6), to: today });
    if (p === "month") setRange({ from: `${today.slice(0, 8)}01`, to: today });
    if (p === "custom") setDraft(range);
  }
  function applyCustom() {
    if (!draft.from || !draft.to || draft.from > draft.to) { toast({ variant: "destructive", title: "The From date must be on or before the To date." }); return; }
    const n = (Date.parse(draft.to) - Date.parse(draft.from)) / 86_400_000 + 1;
    if (n > MAX_HISTORY_DAYS) { toast({ variant: "destructive", title: `Select at most ${MAX_HISTORY_DAYS} days.` }); return; }
    setRange(draft);
  }
  const sub = `${dmy(range.from)} – ${dmy(range.to)}`;
  const xlsx = (title: string, headers: string[], rows: (string | number)[][]) =>
    void downloadTableXlsx({ title, subtitle: sub, headers, rows }, `${title.replace(/\s+/g, "_")}_${range.from}_${range.to}.xlsx`);
  const faculty = [...(d?.faculty ?? [])].sort((a, b) => {
    const x = a[sortF], y = b[sortF];
    return typeof x === "number" && typeof y === "number" ? y - x || a.name.localeCompare(b.name) : String(x).localeCompare(String(y));
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-2">
        {([["7", "Last 7 Days"], ["month", "This Month"], ["custom", `Custom (up to ${MAX_HISTORY_DAYS} days)`]] as const).map(([k, l]) => (
          <Button key={k} size="sm" variant={preset === k ? "default" : "outline"} onClick={() => pick(k)}>{l}</Button>
        ))}
        {preset === "custom" && <>
          <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" className="w-40" value={draft.from} max={draft.to || today} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" className="w-40" value={draft.to} min={draft.from || undefined} max={today} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></div>
          <Button size="sm" onClick={applyCustom}>Show</Button>
        </>}
        <span className="ml-1 text-sm text-muted-foreground">{sub}</span>
      </div>
      {q.isFetching && !d && <p className="text-xs text-muted-foreground">Working out each day of the range - this can take up to a minute for a month.</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Kpi icon={BookOpenCheck} label="Classes Posted" loading={q.isLoading} error={q.isError} value={d ? d.totals.posted : "-"} unit={d ? ` of ${d.totals.due}` : undefined} tone={d && d.totals.notPosted ? "crit" : undefined} sub={d ? `${d.totals.notPosted} not posted` : undefined} />
        <Kpi icon={UserCheck} label="Student Attendance" loading={q.isLoading} error={q.isError} value={fmtPct(d?.totals.pct)} sub={d ? `${d.totals.classDays} class days` : undefined} />
        <Kpi icon={CalendarOff} label="Leave Days" loading={q.isLoading} error={q.isError} value={d?.totals.leaveDays ?? "-"} sub="faculty days on leave" />
        <Kpi icon={ArrowLeftRight} label="Adjustments" loading={q.isLoading} error={q.isError} value={d?.totals.adjustments ?? "-"} tone={d && d.totals.coverMissing ? "crit" : undefined} sub={d ? (d.totals.coverMissing ? `${d.totals.coverMissing} periods without cover` : "No cover missing") : undefined} />
        <Kpi icon={Clock} label="Late Marks" loading={q.isLoading} error={q.isError} value={d?.totals.late ?? "-"} sub={d ? `${d.totals.offline} offline` : undefined} />
      </div>

      <Panel title="Day by Day" sub="Choose a day to open its Day Report." loading={q.isLoading} error={q.isError} onRetry={() => void q.refetch()}>
        {d && <>
          <ExportButton onClick={() => xlsx("Day by Day", ["Date", "Classes Due", "Posted", "Not Posted", "Attendance %", "Absent All Day", "On Leave", "Cover Missing", "Adjustments", "Permissions", "Late", "Offline"],
            d.days.map((x) => [x.date, x.due, x.posted, x.notPosted, x.pct ?? "", x.absentAllDay, x.onLeave, x.coverMissing, x.adjustments, x.permissions, x.late, x.offline]))} />
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="text-right text-xs text-muted-foreground"><tr>{["Day", "Classes Posted", "Not Posted", "Attendance", "Absent All Day", "On Leave", "Adjustments", "Late", "Offline"].map((h, i) => <th key={h} className={cn("px-2 py-1.5 font-medium", i === 0 && "text-left")}>{h}</th>)}</tr></thead>
            <tbody className="divide-y">{d.days.map((x) => x.classDay ? (
              <tr key={x.date} className="cursor-pointer text-right tabular-nums hover:bg-muted/50" onClick={() => onOpenDay(x.date)}>
                <td className="px-2 py-1.5 text-left font-medium text-primary">{weekday(x.date)} {dmy(x.date)}</td>
                <td className="px-2 py-1.5">{x.posted} of {x.due}</td>
                <td className={cn("px-2 py-1.5", x.notPosted && "font-semibold text-red-700 dark:text-red-300")}>{x.notPosted}</td>
                <td className={cn("px-2 py-1.5", (x.pct ?? 100) < SHORT && "font-semibold text-red-700 dark:text-red-300")}>{fmtPct(x.pct)}</td>
                <td className="px-2 py-1.5">{x.absentAllDay}</td>
                <td className="px-2 py-1.5">{x.onLeave}{x.coverMissing ? <span className="ml-1 text-xs text-red-700 dark:text-red-300">({x.coverMissing} no cover)</span> : null}</td>
                <td className="px-2 py-1.5">{x.adjustments}</td><td className="px-2 py-1.5">{x.late}</td><td className="px-2 py-1.5">{x.offline}</td>
              </tr>
            ) : (
              <tr key={x.date} className="text-muted-foreground"><td className="px-2 py-1.5">{weekday(x.date)} {dmy(x.date)}</td><td colSpan={8} className="px-2 py-1.5">No classes</td></tr>
            ))}</tbody>
          </table></div>
        </>}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="By Faculty" sub="Classes from the timetable that day, adjustments and leave cover included. Choose a column to sort." loading={q.isLoading} error={q.isError}>
          {d && <>
            <ExportButton onClick={() => xlsx("By Faculty", ["Faculty", "Due", "Posted", "Not Posted", "Late", "Offline", "Leave Days", "Permissions", "Gave", "Took"],
              faculty.map((f) => [f.name, f.due, f.posted, f.notPosted, f.late, f.offline, f.leaveDays, f.permissions, f.gave, f.took]))} />
            <div className="max-h-[520px] overflow-auto"><table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-right text-xs text-muted-foreground"><tr>
                {([["name", "Faculty"], ["due", "Due"], ["posted", "Posted"], ["notPosted", "Not Posted"], ["late", "Late"], ["leaveDays", "Leave Days"], ["permissions", "Permissions"], ["gave", "Gave"], ["took", "Took"]] as const).map(([k, l], i) => (
                  <th key={k} className={cn("px-2 py-1.5 font-medium", i === 0 && "text-left")}><button type="button" onClick={() => setSortF(k)} className={cn("hover:text-foreground", sortF === k && "text-foreground underline")}>{l}</button></th>
                ))}
              </tr></thead>
              <tbody className="divide-y">{faculty.map((f) => (
                <tr key={f.name} className="text-right tabular-nums">
                  <td className="px-2 py-1.5 text-left">{f.name}</td><td className="px-2 py-1.5">{f.due}</td><td className="px-2 py-1.5">{f.posted}</td>
                  <td className={cn("px-2 py-1.5", f.notPosted && "font-semibold text-red-700 dark:text-red-300")}>{f.notPosted}</td>
                  <td className="px-2 py-1.5">{f.late}</td><td className="px-2 py-1.5">{f.leaveDays}</td><td className="px-2 py-1.5">{f.permissions}</td><td className="px-2 py-1.5">{f.gave}</td><td className="px-2 py-1.5">{f.took}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </>}
        </Panel>
        <Panel title="By Section" sub="Attendance over the range, same counting as the reports." loading={q.isLoading} error={q.isError}>
          {d && <>
            <ExportButton onClick={() => xlsx("By Section", ["Section", "Department", "Students", "Classes Held", "Attendance %", "Below 75%"], d.sections.map((s) => [s.label, s.department, s.strength, s.classes, s.pct ?? "", s.below]))} />
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-right text-xs text-muted-foreground"><tr>{["Section", "Students", "Classes Held", "Attendance", "Below 75%"].map((h, i) => <th key={h} className={cn("px-2 py-1.5 font-medium", i === 0 && "text-left")}>{h}</th>)}</tr></thead>
              <tbody className="divide-y">{d.sections.map((s) => (
                <tr key={s.label + s.department} className="text-right tabular-nums">
                  <td className="px-2 py-1.5 text-left">{s.label}</td><td className="px-2 py-1.5">{s.strength}</td><td className="px-2 py-1.5">{s.classes}</td>
                  <td className={cn("px-2 py-1.5", (s.pct ?? 100) < SHORT && "font-semibold text-red-700 dark:text-red-300")}>{fmtPct(s.pct)}</td>
                  <td className="px-2 py-1.5">{s.below}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </>}
        </Panel>
      </div>
    </div>
  );
}

function ExportButton({ onClick }: { onClick: () => void }) {
  return <div className="-mt-1 mb-2 flex justify-end"><Button size="sm" variant="outline" onClick={onClick}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button></div>;
}
