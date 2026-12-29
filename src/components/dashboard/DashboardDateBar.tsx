"use client";

import { useRef } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { shiftDay, type DashboardDate } from "@/hooks/useDashboardDate";

// The dashboard's day picker, inside the banner's status card (Principal / VP, College Office, HOD, Faculty): the
// day shown as DD/MM/YYYY with its weekday, Previous / Next Day either side, a click on the date opens the calendar,
// and "Today" goes back. Made for the banners' dark background (white text on translucent white).
//
// The calendar is the browser's own date picker (an invisible date input over the date, as components/ui/date-field
// does), so the box shown is always DD/MM/YYYY.

const weekday = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
};

export function BannerDatePicker({ day, title, className }: { day: DashboardDate; title?: string; className?: string }) {
  const native = useRef<HTMLInputElement | null>(null);
  const prev = shiftDay(day.date, -1);
  const next = shiftDay(day.date, 1);
  const open = () => {
    const node = native.current;
    if (!node) return;
    try { node.showPicker(); } catch { node.focus(); }
  };
  const arrow = "grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white/90 transition hover:bg-white/15 disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-white/75">{title ?? (day.isToday ? "Today" : "Day Shown")}</p>
        {!day.isToday && (
          <button type="button" onClick={() => day.setDate(null)}
            className="rounded-full border border-white/30 bg-white/15 px-2.5 py-0.5 text-xs font-semibold text-white transition hover:bg-white/25">
            Back to Today
          </button>
        )}
      </div>
      <div className="flex items-center gap-1 rounded-xl border border-white/25 bg-white/10 p-1">
        <button type="button" className={arrow} aria-label="Previous Day" title="Previous Day" disabled={prev < day.earliest} onClick={() => day.setDate(prev)}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="relative min-w-0 flex-1">
          <button type="button" onClick={open} aria-label={`Date ${day.label}. Open Calendar`}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg px-2 text-white transition hover:bg-white/15">
            <CalendarDays className="h-4 w-4 shrink-0 text-white/80" />
            <span className="text-base font-semibold tabular-nums">{day.label}</span>
            <span className="text-xs text-white/75">{day.isToday ? "Today" : weekday(day.date)}</span>
          </button>
          {/* Lies over the date so a tap lands on the date input itself (several phone browsers ignore showPicker()
              on an input that cannot be touched); never visible. */}
          <input ref={native} type="date" value={day.date} min={day.earliest} max={day.today} tabIndex={-1} aria-hidden="true"
            onChange={(e) => { if (e.target.value) day.setDate(e.target.value); }} onClick={open}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer" />
        </div>
        <button type="button" className={arrow} aria-label="Next Day" title="Next Day" disabled={day.isToday} onClick={() => day.setDate(next)}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** Under the day's status on a past day: what still follows today. */
export function PastDayNote({ day }: { day: DashboardDate }) {
  if (day.isToday) return null;
  return <p className="text-xs text-white/70">Approvals and actions stay on today.</p>;
}
