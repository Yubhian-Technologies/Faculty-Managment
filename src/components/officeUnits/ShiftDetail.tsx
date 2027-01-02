"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import { EmptyState } from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { istDateKey } from "@/lib/attendance/istTime";
import type { OfficeShift } from "@/lib/officeUnits/config";
import type { DayMark, ShiftCounts, ShiftPerson, ShiftTrends } from "@/lib/officeUnits/shiftTrends";
import { cn, dmy } from "@/lib/utils";

// One shift's month: the headline figures, who came in how on each day, and each person's days.
type Data = ShiftTrends & { shift: OfficeShift; month: string; today: string };

/** The four series, in the fixed order of the chart tokens (globals.css). */
const SERIES = [
  { key: "onTime", label: "On Time", fill: "bg-chart-on-time", count: (c: ShiftCounts) => c.onTime + c.onDuty },
  { key: "late", label: "Late", fill: "bg-chart-late", count: (c: ShiftCounts) => c.late },
  { key: "leave", label: "Leave or Half Day", fill: "bg-chart-leave", count: (c: ShiftCounts) => c.leave + c.halfDay },
  { key: "absent", label: "Absent or Not Marked", fill: "bg-chart-absent", count: (c: ShiftCounts) => c.absent + c.missed },
] as const;

const MARKS: Record<DayMark, { label: string; fill: string }> = {
  onTime: { label: "On Time", fill: "bg-chart-on-time" },
  onDuty: { label: "On Duty", fill: "bg-chart-on-time" },
  late: { label: "Late", fill: "bg-chart-late" },
  halfDay: { label: "Half Day", fill: "bg-chart-leave" },
  leave: { label: "On Leave", fill: "bg-chart-leave" },
  absent: { label: "Absent", fill: "bg-chart-absent" },
  missed: { label: "Not Marked", fill: "bg-chart-absent" },
  holiday: { label: "Holiday", fill: "bg-border" },
  none: { label: "Nothing Yet", fill: "border bg-card" },
};

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

function DailyChart({ days }: { days: Data["days"] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.expected));
  const shown = active === null ? null : days[active];
  return (
    <section className="rounded-xl border bg-card p-4 sm:p-6" aria-labelledby="daily-heading">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 id="daily-heading" className="text-base font-semibold text-foreground">Daily Arrivals</h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-2 text-xs text-muted-foreground"><span className={cn("h-2 w-2 rounded-full", s.fill)} aria-hidden="true" />{s.label}</li>
          ))}
        </ul>
      </div>
      <p className="mt-3 min-h-5 text-sm text-muted-foreground" aria-live="polite">
        {shown
          ? <><span className="font-medium text-foreground">{dmy(shown.date)}</span> · {SERIES.filter((s) => s.count(shown) > 0).map((s) => `${s.count(shown)} ${s.label}`).join(", ") || (shown.expected ? "Nothing recorded yet" : "No one on this shift")}</>
          : "Point at or tap a day to see its figures."}
      </p>
      <div className="mt-2 flex gap-2">
        <div className="flex h-40 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          <span>{max}</span><span>0</span>
        </div>
        <div className="min-w-0 flex-1">
          {/* One focus stop: arrow keys move through the days (31 buttons could not be 40px wide on a phone). */}
          <div role="group" tabIndex={0} aria-label="Daily arrivals chart. Use the left and right arrow keys to read each day."
            className="flex h-40 items-stretch gap-px rounded-t-sm border-b focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-1"
            onMouseLeave={() => setActive(null)} onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              setActive((i) => i === null ? days.length - 1 : Math.min(days.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1))));
            }}>
            {days.map((day, i) => (
              <div key={day.date} data-chart-day onMouseEnter={() => setActive(i)} onClick={() => setActive(i)}
                className={cn("flex min-w-0 flex-1 flex-col-reverse items-center gap-0.5 rounded-t-sm", active === i && "bg-accent")}>
                {SERIES.map((s) => {
                  const n = s.count(day);
                  return n > 0 ? <span key={s.key} className={cn("w-full max-w-6 last:rounded-t", s.fill)} style={{ height: `${(n / max) * 100}%` }} /> : null;
                })}
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-px text-xs tabular-nums text-muted-foreground sm:gap-1" aria-hidden="true">
            {days.map((day, i) => <span key={day.date} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">{i % 5 === 0 ? Number(day.date.slice(8)) : ""}</span>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function PersonRow({ person }: { person: ShiftPerson }) {
  return (
    <li className="grid gap-3 p-4 lg:grid-cols-[minmax(12rem,1fr)_auto] lg:items-center lg:gap-6">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={person.name} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{person.name}</p>
          {person.designation && <p className="truncate text-xs text-muted-foreground">{person.designation}</p>}
        </div>
      </div>
      <dl className="grid grid-cols-4 gap-2 lg:w-96">
        {SERIES.map((s) => (
          <div key={s.key}>
            <dd className="text-lg font-semibold tabular-nums text-foreground">{s.count(person.counts)}</dd>
            <dt className="text-xs text-muted-foreground">{s.key === "leave" ? "Leave" : s.key === "absent" ? "Absent" : s.label}</dt>
          </div>
        ))}
      </dl>
      <ol className="flex flex-wrap gap-1 lg:col-span-2" aria-label={`Days of ${person.name}`}>
        {person.days.map((d) => {
          const text = `${dmy(d.date)}: ${MARKS[d.mark].label}${d.checkIn ? `, in ${d.checkIn}` : ""}${d.checkOut ? `, out ${d.checkOut}` : ""}`;
          return <li key={d.date} title={text} className={cn("h-3 w-3 rounded-sm", MARKS[d.mark].fill)}><span className="sr-only">{text}</span></li>;
        })}
      </ol>
    </li>
  );
}

export function ShiftDetail({ unit, shiftId, backHref }: { unit: string; shiftId: string; backHref: string }) {
  const thisMonth = istDateKey().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const query = useQuery({
    queryKey: ["shift-trends", unit, shiftId, month],
    queryFn: async () => {
      const res = await fetch(`/api/college/office-units/shifts?${new URLSearchParams({ unit, shift: shiftId, month })}`);
      if (!res.ok) throw new Error("load");
      return (await res.json()) as Data;
    },
  });
  const data = query.data;
  const shift = data?.shift;

  const figures = data && [
    { label: "Staff", value: String(data.people.length) },
    { label: "On-Time Arrivals", value: data.onTimeRate === null ? "–" : `${data.onTimeRate}%` },
    { label: "Late Arrivals", value: String(data.totals.late) },
    { label: "Leave Days", value: String(data.totals.leave + data.totals.halfDay) },
    { label: "Absent or Not Marked", value: String(data.totals.absent + data.totals.missed) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={shift ? shift.name : "Shift"}
        description={shift ? `${shift.startTime} to ${shift.endTime} · ${shift.graceMinutes} min grace · ${unit}` : unit}
        backHref={backHref}
        className="mb-0"
        actions={
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" aria-label="Previous Month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
            <span className="min-w-36 text-center text-sm font-medium text-foreground" aria-live="polite">{monthName(month)}</span>
            <Button variant="outline" size="sm" aria-label="Next Month" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        }
      />
      {query.isError ? <ErrorState title="Unable to load the shift." onRetry={() => void query.refetch()} />
        : !data ? <div className="space-y-4" aria-busy="true"><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-64 animate-pulse rounded-xl bg-muted" /></div>
        : data.people.length === 0 ? (
          <div className="rounded-xl border bg-card"><EmptyState art="team" title="No one is on this shift" description="Add staff to it in the shift timetable, then their check-ins show here." /></div>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-5">
              {figures!.map((f) => (
                <div key={f.label} className="bg-card p-4 last:col-span-2 sm:last:col-span-1">
                  <dt className="text-sm text-muted-foreground">{f.label}</dt>
                  <dd className="mt-1 text-2xl font-semibold text-foreground">{f.value}</dd>
                </div>
              ))}
            </dl>
            <DailyChart days={data.days} />
            <section className="rounded-xl border bg-card" aria-labelledby="staff-heading">
              <h2 id="staff-heading" className="border-b p-4 text-base font-semibold text-foreground">Staff on This Shift</h2>
              <ul className="divide-y">{data.people.map((p) => <PersonRow key={p.uid} person={p} />)}</ul>
            </section>
          </>
        )}
    </div>
  );
}
