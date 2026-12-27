"use client";

import { CalendarDays, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { shiftDay, type DashboardDate } from "@/hooks/useDashboardDate";

// The date box at the top of a dashboard (Principal / VP, College Office, HOD, Faculty): pick a past day to see that
// day's figures; Today goes back. `bare` = no card of its own (placed inside another bar, e.g. the Principal's filter).
export function DashboardDateBar({ day, bare, className }: { day: DashboardDate; bare?: boolean; className?: string }) {
  const prev = shiftDay(day.date, -1);
  const next = shiftDay(day.date, 1);
  const controls = (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Date
        <Input type="date" className="w-40" value={day.date} min={day.earliest} max={day.today}
          onChange={(e) => { if (e.target.value) day.setDate(e.target.value); }} aria-label="Dashboard date" />
      </label>
      <Button variant="outline" size="sm" className="w-9 px-0" aria-label="Previous Day" title="Previous Day" disabled={prev < day.earliest} onClick={() => day.setDate(prev)}>
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button variant="outline" size="sm" className="w-9 px-0" aria-label="Next Day" title="Next Day" disabled={day.isToday} onClick={() => day.setDate(next)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
      {!day.isToday && <Button variant="outline" size="sm" onClick={() => day.setDate(null)}>Today</Button>}
    </div>
  );
  const note = !day.isToday && (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>Showing <b className="font-semibold text-foreground">{day.longLabel}</b>. Approvals, Needs Your Attention and every action are today&apos;s.</span>
    </p>
  );
  if (bare) return <div className={cn("flex flex-col gap-2", className)}>{controls}{note}</div>;
  return (
    <section aria-label="Dashboard date" className={cn("flex flex-col gap-2 rounded-2xl border bg-card px-4 py-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="flex items-center gap-2 text-sm font-medium"><CalendarDays className="h-4 w-4 text-primary" />{day.isToday ? "Today" : day.label}</div>
      <div className="flex flex-col gap-2 sm:items-end">{controls}{note}</div>
    </section>
  );
}
