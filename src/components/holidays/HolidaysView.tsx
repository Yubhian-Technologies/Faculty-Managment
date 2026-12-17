"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { AcademicCalendarView } from "@/components/semester/AcademicCalendarView";
import { HolidaySheet, toYmd } from "@/components/holidays/HolidaySheet";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { SEM_BREAK_LABELS } from "@/types";
import type { Holiday, SemBreak, SummerHoliday } from "@/types";

// The college's holiday list, read-only, laid out like the printed yearly list. Academics / College Office maintain it
// (academics/holidays).
// Students: their own holidays (the server leaves out ones given to other years / branches).
// Staff (HOD, Faculty): every holiday - a holiday given to some years / branches only names them.
export function HolidaysView({ forStaff = false, calendarTab = true }: { forStaff?: boolean; calendarTab?: boolean }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [semBreaks, setSemBreaks] = useState<SemBreak[]>([]);
  const [summer, setSummer] = useState<SummerHoliday[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [year, setYear] = useState(() => istDateKey().slice(0, 4));
  const [tab, setTab] = useState<"HOLIDAYS" | "CALENDAR">("HOLIDAYS");

  useEffect(() => {
    Promise.all([
      fetch("/api/college/holidays").then((r) => (r.ok ? r.json() : { holidays: [] })),
      fetch("/api/college/sem-breaks").then((r) => (r.ok ? r.json() : { semBreaks: [] })),
      fetch("/api/college/summer-holidays").then((r) => (r.ok ? r.json() : { summerHolidays: [] })),
    ])
      .then(([h, s, v]) => {
        setHolidays((h as { holidays?: Holiday[] }).holidays ?? []);
        setSemBreaks((s as { semBreaks?: SemBreak[] }).semBreaks ?? []);
        setSummer((v as { summerHolidays?: SummerHoliday[] }).summerHolidays ?? []);
      })
      .catch(() => toast({ title: "Unable to load holidays", variant: "destructive" }))
      .finally(() => setIsLoading(false));
  }, []);

  const inYear = (r: { fromDate: Parameters<typeof formatDate>[0]; toDate: Parameters<typeof formatDate>[0] }) =>
    toYmd(r.fromDate).slice(0, 4) <= year && year <= toYmd(r.toDate).slice(0, 4);
  const shownBreaks = semBreaks.filter(inYear);
  const shownSummer = summer.filter(inYear);

  return (
    <div className="space-y-6">
      <PageHeader title="Holidays" description={calendarTab ? "View the official holiday schedule and the academic calendar of the year." : "View the official holiday schedule of the year."} />
      {calendarTab && <SegmentedTabs value={tab} onChange={(v) => setTab(v as "HOLIDAYS" | "CALENDAR")} options={[{ key: "HOLIDAYS", label: "Holidays" }, { key: "CALENDAR", label: "Academic Calendar" }]} />}

      {calendarTab && tab === "CALENDAR" ? (
        <AcademicCalendarView />
      ) : isLoading ? (
        <TableSkeleton />
      ) : (
        <>
          <HolidaySheet holidays={holidays} year={year} onYearChange={setYear} forStaff={forStaff} />

          {(shownBreaks.length > 0 || shownSummer.length > 0) && (
            <Card>
              <CardHeader><CardTitle className="text-base">Breaks</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {shownBreaks.map((b) => (
                  <p key={b.id}>
                    <span className="font-medium">{SEM_BREAK_LABELS[b.kind]}</span>: {formatDate(b.fromDate)} to {formatDate(b.toDate)}
                    {forStaff && <span className="text-xs text-muted-foreground"> (students only)</span>}
                  </p>
                ))}
                {shownSummer.map((s) => (
                  <p key={s.id}><span className="font-medium">Summer Vacation</span>: {formatDate(s.fromDate)} to {formatDate(s.toDate)}</p>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
