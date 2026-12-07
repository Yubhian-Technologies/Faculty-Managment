"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { holidayYearTable } from "@/lib/college/holidayYearTable";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { HOLIDAY_CATEGORY_LABELS, HOLIDAY_AUDIENCE_LABELS, SEM_BREAK_LABELS } from "@/types";
import type { Holiday, SemBreak, SummerHoliday } from "@/types";

// "YYYY-MM-DD" from formatDate's DD/MM/YYYY, so strings and Timestamps both work.
const toYmd = (d: Parameters<typeof formatDate>[0]) => formatDate(d).split("/").reverse().join("-");

// Under the occasion's name: only what the plain list would otherwise lose.
function holidayNote(h: Holiday, forStaff: boolean): string {
  return [
    h.category && h.category !== "REGULAR" ? HOLIDAY_CATEGORY_LABELS[h.category] : "",
    forStaff ? holidayScopeLabel(h) : "",
    forStaff && h.appliesTo === "STUDENTS" ? HOLIDAY_AUDIENCE_LABELS.STUDENTS : "",
    h.hostelersOutingAllowed == null ? "" : h.hostelersOutingAllowed ? "Hostellers: outing permitted" : "Hostellers: no outing",
  ].filter(Boolean).join(" · ");
}

// The college's holiday list, read-only, laid out like the printed yearly list. Academics / College Office maintain it
// (academics/holidays).
// Students: their own holidays (the server leaves out ones given to other years / branches).
// Staff (HOD, Faculty): every holiday - a holiday given to some years / branches only names them.
export function HolidaysView({ forStaff = false }: { forStaff?: boolean }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [semBreaks, setSemBreaks] = useState<SemBreak[]>([]);
  const [summer, setSummer] = useState<SummerHoliday[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [year, setYear] = useState(() => istDateKey().slice(0, 4));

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

  const dated = useMemo(() => holidays.map((h) => ({ ...h, ymd: toYmd(h.date) })), [holidays]);
  const years = useMemo(
    () => Array.from(new Set([istDateKey().slice(0, 4), ...dated.map((h) => h.ymd.slice(0, 4))])).sort().reverse(),
    [dated]
  );
  const table = useMemo(() => holidayYearTable(dated, year), [dated, year]);
  const inYear = (r: { fromDate: Parameters<typeof formatDate>[0]; toDate: Parameters<typeof formatDate>[0] }) =>
    toYmd(r.fromDate).slice(0, 4) <= year && year <= toYmd(r.toDate).slice(0, 4);
  const shownBreaks = semBreaks.filter(inYear);
  const shownSummer = summer.filter(inYear);

  return (
    <div className="space-y-6">
      <PageHeader title="Holidays" description="View the official holiday schedule of the year." />

      <div className="w-48">
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger aria-label="Year"><SelectValue /></SelectTrigger>
          <SelectContent>
            {years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <TableSkeleton />
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle className="text-center text-base uppercase">List of Holidays :: {year}</CardTitle></CardHeader>
            <CardContent>
              {table.every((m) => m.rows.length === 0) ? (
                <EmptyState title="No holidays listed" description="Nothing has been added for this year yet." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm [&_td]:border [&_td]:px-4 [&_td]:py-2 [&_th]:border [&_th]:px-4 [&_th]:py-2.5">
                    <thead className="bg-muted text-xs font-semibold uppercase tracking-wide">
                      <tr>
                        <th scope="col">Month</th>
                        <th scope="col">Date</th>
                        <th scope="col">Day</th>
                        <th scope="col">Festival / Public Holiday</th>
                      </tr>
                    </thead>
                    {table.map(({ month, rows }) => (
                      <tbody key={month}>
                        {rows.length === 0 ? (
                          <tr>
                            <th scope="rowgroup" className="text-left font-semibold uppercase">{month}</th>
                            <td colSpan={3} className="text-center text-muted-foreground">NIL</td>
                          </tr>
                        ) : (
                          rows.map((row, i) => (
                            <tr key={row.ymd}>
                              {i === 0 && <th scope="rowgroup" rowSpan={rows.length} className="text-left font-semibold uppercase">{month}</th>}
                              <td className="whitespace-nowrap">{formatDate(row.ymd)}</td>
                              <td className="uppercase">{row.weekday}</td>
                              <td>
                                {row.items.map((h) => {
                                  const note = holidayNote(h, forStaff);
                                  return (
                                    <div key={h.id}>
                                      <p className="font-medium uppercase text-foreground">{h.name}</p>
                                      {note && <p className="text-xs text-muted-foreground">{note}</p>}
                                    </div>
                                  );
                                })}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    ))}
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {(shownBreaks.length > 0 || shownSummer.length > 0) && (
            <Card>
              <CardHeader><CardTitle className="text-base">Breaks</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {shownBreaks.map((b) => (
                  <p key={b.id}>
                    <span className="font-medium">{SEM_BREAK_LABELS[b.kind]}</span>: {formatDate(b.fromDate)} to {formatDate(b.toDate)}
                    {forStaff && <span className="text-xs text-muted-foreground"> (students only)</span>}
                    {b.hostelersOutingAllowed != null && (
                      <span className="text-xs text-muted-foreground"> - {b.hostelersOutingAllowed ? "outing permitted" : "no outing"}</span>
                    )}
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
