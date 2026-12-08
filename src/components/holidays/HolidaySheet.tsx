"use client";

import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { holidayYearTable, splitHolidays } from "@/lib/college/holidayYearTable";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { HOLIDAY_CATEGORY_LABELS, HOLIDAY_AUDIENCE_LABELS } from "@/types";
import type { Holiday } from "@/types";

// The government order each year's list follows, as printed on the circular. A year not listed shows no line.
const GOVT_ORDER: Record<string, string> = { "2026": "G.O.Rt.No.2276 dt. 04/12/2025" };

const TABLE = "w-full border-collapse text-sm [&_td]:border [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:px-3 [&_th]:py-2.5";
const HEAD = "bg-muted text-xs font-semibold uppercase tracking-wide";

/** "YYYY-MM-DD" from formatDate's DD/MM/YYYY, so strings and Timestamps both work. */
export const toYmd = (d: Parameters<typeof formatDate>[0]) => formatDate(d).split("/").reverse().join("-");

// Under the occasion's name: only what the printed list would otherwise lose.
function holidayNote(h: Holiday, forStaff: boolean): string {
  return [
    h.category && h.category !== "REGULAR" ? HOLIDAY_CATEGORY_LABELS[h.category] : "",
    forStaff ? holidayScopeLabel(h) : "",
    forStaff && h.appliesTo === "STUDENTS" ? HOLIDAY_AUDIENCE_LABELS.STUDENTS : "",
    h.hostelersOutingAllowed == null ? "" : h.hostelersOutingAllowed ? "Hostellers: outing permitted" : "Hostellers: no outing",
  ].filter(Boolean).join(" · ");
}

function Occasion({ holiday, forStaff }: { holiday: Holiday; forStaff: boolean }) {
  const note = holidayNote(holiday, forStaff);
  return (
    <div>
      <p className="font-medium uppercase text-foreground">{holiday.name}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function MonthTable({ items, year, forStaff, onlyMonthsWithHolidays = false }: {
  items: (Holiday & { ymd: string })[];
  year: string;
  forStaff: boolean;
  onlyMonthsWithHolidays?: boolean;
}) {
  const months = holidayYearTable(items, year).filter((m) => !onlyMonthsWithHolidays || m.rows.length > 0);
  if (months.length === 0) return <p className="text-sm text-muted-foreground">No special holidays in {year}.</p>;
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead className={HEAD}>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Date</th>
            <th scope="col">Day</th>
            <th scope="col">Festival / Public Holiday</th>
          </tr>
        </thead>
        {months.map(({ month, rows }) => (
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
                  <td>{row.items.map((h) => <Occasion key={h.id} holiday={h} forStaff={forStaff} />)}</td>
                </tr>
              ))
            )}
          </tbody>
        ))}
      </table>
    </div>
  );
}

// The printed yearly list: regular holidays (with the ones falling on Sundays and the circular's notes under them)
// beside the special holidays.
export function HolidaySheet({ holidays, year, onYearChange, forStaff = false }: {
  holidays: Holiday[];
  year: string;
  onYearChange: (year: string) => void;
  forStaff?: boolean;
}) {
  const dated = useMemo(() => holidays.map((h) => ({ ...h, ymd: toYmd(h.date) })), [holidays]);
  const years = useMemo(
    () => Array.from(new Set([istDateKey().slice(0, 4), ...dated.map((h) => h.ymd.slice(0, 4))])).sort().reverse(),
    [dated]
  );
  const { regular, sunday, special } = useMemo(() => splitHolidays(dated, year), [dated, year]);

  return (
    <div className="space-y-4">
      <div className="w-48">
        <Select value={year} onValueChange={onYearChange}>
          <SelectTrigger aria-label="Year"><SelectValue /></SelectTrigger>
          <SelectContent>
            {years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <h2 className="text-center text-base font-semibold uppercase underline underline-offset-4">Tentative List of Holidays :: {year}</h2>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Regular Holidays</CardTitle></CardHeader>
            <CardContent><MonthTable items={regular} year={year} forStaff={forStaff} /></CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Festivals / Public Holidays Coming on Sundays During the Year {year}</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className={TABLE}>
                  <thead className={HEAD}>
                    <tr>
                      <th scope="col">S.No</th>
                      <th scope="col">Day</th>
                      <th scope="col">Date</th>
                      <th scope="col">Name of the Occasion / Festival</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sunday.length === 0 && (
                      <tr><td colSpan={4} className="text-center text-muted-foreground">NIL</td></tr>
                    )}
                    {sunday.map((h, i) => (
                      <tr key={h.id}>
                        <td className="text-center">{i + 1}</td>
                        <td className="uppercase">Sunday</td>
                        <td className="whitespace-nowrap">{formatDate(h.ymd)}</td>
                        <td><Occasion holiday={h} forStaff={forStaff} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-3 text-sm text-muted-foreground">
            <p>
              * If there is any change of date in respect of holidays, i.e. Ramzan (Eid-ul-Fitr), Bakrid (Eid-ul-Azha), Muharrum and
              Eid-Miladun-Nabi as per the moon sight, or any other holiday declared by Government, it shall be announced later based on
              the change in date announced by the State Government at that point of time.
            </p>
            {GOVT_ORDER[year] && (
              <p className="font-medium">
                The above holidays are as per the Govt. of AP {GOVT_ORDER[year]}, the list of holidays announced for the year {year}.
              </p>
            )}
          </div>
        </div>

        <Card className="min-w-0">
          <CardHeader><CardTitle className="text-base">Special Holidays</CardTitle></CardHeader>
          <CardContent><MonthTable items={special} year={year} forStaff={forStaff} onlyMonthsWithHolidays /></CardContent>
        </Card>
      </div>
    </div>
  );
}
