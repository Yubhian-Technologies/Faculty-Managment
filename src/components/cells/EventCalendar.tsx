"use client";

import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getISTParts, istDateKeyFromParts } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import { PHASE_LABEL, Pill, TONE, type EventPhase } from "./eventStatus";

// A month of events. Each day shows up to two events as tinted chips (a count on small screens); selecting a day lists its
// events underneath, and choosing one opens its overview. Days are IST calendar days, worked out from the date keys the events
// are stored with, never from the viewer's own clock.

export interface CalendarEvent { id: string; title: string; startAt: string; endAt: string; venue: string; phase: EventPhase }

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const key = (y: number, m: number, d: number) => istDateKeyFromParts(y, m, d);

export function EventCalendar({ events, onOpen }: { events: CalendarEvent[]; onOpen: (id: string) => void }) {
  const today = getISTParts();
  const [cursor, setCursor] = useState({ y: today.year, m: today.month });
  const todayKey = key(today.year, today.month, today.day);
  const [picked, setPicked] = useState<string | null>(todayKey);

  const onDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events) {
      // An event covers every day from its start date to its end date.
      let [y, m, d] = e.startAt.slice(0, 10).split("-").map(Number);
      const last = e.endAt.slice(0, 10);
      for (let guard = 0; guard < 62; guard++) {
        const k = key(y, m, d);
        if (k > last) break;
        map.set(k, [...(map.get(k) ?? []), e]);
        d += 1;
        if (d > daysIn(y, m)) { d = 1; m += 1; if (m > 12) { m = 1; y += 1; } }
      }
    }
    for (const list of map.values()) list.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return map;
  }, [events]);

  const lead = (new Date(Date.UTC(cursor.y, cursor.m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const total = daysIn(cursor.y, cursor.m);
  const cells = Array.from({ length: Math.ceil((lead + total) / 7) * 7 }, (_, i) => (i < lead || i >= lead + total ? null : i - lead + 1));
  const step = (by: number) => setCursor((c) => { const n = c.m - 1 + by; return { y: c.y + Math.floor(n / 12), m: (((n % 12) + 12) % 12) + 1 }; });
  const selected = picked ? onDay.get(picked) ?? [] : [];
  const monthCount = [...onDay.keys()].filter((k) => k.startsWith(`${cursor.y}-${String(cursor.m).padStart(2, "0")}`)).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold tracking-tight">{MONTH_NAMES[cursor.m - 1]} {cursor.y}</h2>
          <span className="text-xs text-muted-foreground tabular-nums">{monthCount} {monthCount === 1 ? "day" : "days"} with events</span>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => { setCursor({ y: today.year, m: today.month }); setPicked(todayKey); }}>Today</Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft className="size-4" /></Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Next month" onClick={() => step(1)}><ChevronRight className="size-4" /></Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="grid grid-cols-7 border-b bg-muted">{WEEKDAYS.map((w) => <div key={w} className="px-2 py-2 text-center text-xs font-medium text-muted-foreground sm:text-left sm:px-3">{w}</div>)}</div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            if (d === null) return <div key={i} className="min-h-14 border-b border-r bg-muted/40 sm:min-h-24" />;
            const k = key(cursor.y, cursor.m, d);
            const list = onDay.get(k) ?? [];
            const isToday = k === todayKey, isPicked = k === picked;
            return (
              <button key={i} type="button" onClick={() => setPicked(k)} aria-pressed={isPicked} aria-label={`${dmy(k)}${list.length ? `, ${list.length} ${list.length === 1 ? "event" : "events"}` : ""}`}
                className={`flex min-h-14 flex-col items-stretch gap-1 border-b border-r p-1.5 text-left transition-colors hover:bg-muted sm:min-h-24 sm:p-2 ${isPicked ? "bg-primary/5 ring-2 ring-inset ring-primary" : ""}`}>
                <span className={`flex size-6 items-center justify-center self-start rounded-full text-xs tabular-nums ${isToday ? "bg-primary font-semibold text-primary-foreground" : "font-medium text-foreground"}`}>{d}</span>
                <span className="hidden flex-col gap-1 sm:flex">
                  {list.slice(0, 2).map((e) => <span key={e.id} className={`truncate rounded border px-1.5 py-0.5 text-xs ${TONE[PHASE_LABEL[e.phase].tone]}`}>{e.title}</span>)}
                  {list.length > 2 && <span className="px-1 text-xs text-muted-foreground">+{list.length - 2} more</span>}
                </span>
                {list.length > 0 && <span className="flex gap-0.5 sm:hidden" aria-hidden>{list.slice(0, 3).map((e) => <span key={e.id} className="size-1.5 rounded-full bg-primary" />)}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <section className="space-y-3" aria-live="polite">
        <h3 className="flex items-center gap-2 text-base font-medium"><CalendarDays className="size-4 text-muted-foreground" />{picked ? dmy(picked) : "Pick a day"}<span className="text-xs font-normal text-muted-foreground tabular-nums">{selected.length} {selected.length === 1 ? "event" : "events"}</span></h3>
        {selected.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No events on this day.</p> : (
          <ul className="divide-y rounded-xl border bg-card">
            {selected.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onOpen(e.id)} className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-muted">
                  <div className="min-w-0 space-y-1"><p className="truncate text-sm font-medium">{e.title}</p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{e.startAt.slice(11)} to {e.endAt.slice(11)}</span><span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{e.venue}</span></p></div>
                  <Pill tone={PHASE_LABEL[e.phase].tone}>{PHASE_LABEL[e.phase].text}</Pill>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
