"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "@/hooks/useToast";
import type { AcademicCalendar } from "@/lib/college/academicCalendar";
import { getJson, type DeptRow } from "./CalendarEditor";

export interface Programme { catalogId: string; name: string; years: number[] }

/** Programmes, then (once a programme + year are picked) its calendars and the departments with timings for the year. */
export function useCalendarData(catalogId: string, year: number) {
  const [programmes, setProgrammes] = useState<Programme[] | null>(null);
  // Kept with the selection it was loaded for, so changing programme / year shows "loading" without setting state in the effect.
  const [loaded, setLoaded] = useState<{ key: string; calendars: AcademicCalendar[]; departments: DeptRow[] } | null>(null);
  const [tick, setTick] = useState(0);
  const key = `${catalogId}|${year}|${tick}`;
  const ready = catalogId && year && loaded?.key === key ? loaded : null;
  const calendars = ready?.calendars ?? null;
  const departments = ready?.departments ?? null;
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const fail = (e: Error) => toast({ variant: "destructive", title: e.message });

  useEffect(() => {
    getJson<{ programmes: Programme[] }>("/api/college/semester-changeover/dates").then((d) => setProgrammes(d.programmes)).catch((e: Error) => { setProgrammes([]); fail(e); });
  }, []);

  useEffect(() => {
    if (!catalogId || !year) return;
    let live = true;
    Promise.all([
      getJson<{ calendars: AcademicCalendar[] }>(`/api/college/semester-changeover/calendar?catalogId=${encodeURIComponent(catalogId)}`),
      getJson<{ rows: DeptRow[] }>(`/api/college/semester-changeover/dates?catalogId=${encodeURIComponent(catalogId)}&year=${year}`),
    ]).then(([c, d]) => { if (live) setLoaded({ key, calendars: c.calendars, departments: d.rows }); })
      .catch((e: Error) => { if (live) { setLoaded({ key, calendars: [], departments: [] }); fail(e); } });
    return () => { live = false; };
  }, [catalogId, year, key]);

  return { programmes, calendars, departments, reload };
}
