"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { holidayYearTable, splitHolidays } from "@/lib/college/holidayYearTable";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { HOLIDAY_CATEGORY_LABELS, HOLIDAY_AUDIENCE_LABELS } from "@/types";
import type { Holiday } from "@/types";

// The line under each year's list ("... as per the Govt. of AP G.O.Rt.No. ..."). The office types it in per year
// (/api/college/holiday-notes); 2026's is the original printed circular, kept until someone saves a note for it.
const DEFAULT_NOTES: Record<string, string> = {
  "2026": "The above holidays are as per the Govt. of AP G.O.Rt.No.2276 dt. 04/12/2025, the list of holidays announced for the year 2026.",
};
const noteTemplate = (year: string) =>
  `The above holidays are as per the Govt. of AP G.O.Rt.No. ____ dt. __/__/____, the list of holidays announced for the year ${year}.`;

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
export function HolidaySheet({ holidays, year, onYearChange, forStaff = false, canEditNote = false }: {
  holidays: Holiday[];
  year: string;
  onYearChange: (year: string) => void;
  forStaff?: boolean;
  /** Office / Academics / Principal: show the button that adds or edits the year's closing line. */
  canEditNote?: boolean;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    fetch("/api/college/holiday-notes")
      .then((r) => (r.ok ? r.json() : { notes: {} }))
      .then((d: { notes?: Record<string, string> }) => setNotes(d.notes ?? {}))
      .catch(() => {});
  }, []);
  const note = notes[year] ?? DEFAULT_NOTES[year] ?? "";

  async function saveNote() {
    setSaving(true);
    try {
      const res = await fetch("/api/college/holiday-notes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, text: draft }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to save the note.");
      setNotes((n) => {
        const next = { ...n };
        if (draft.trim()) next[year] = draft.trim(); else delete next[year];
        return next;
      });
      // An emptied 2026 note falls back to the printed default, so say so rather than look like nothing happened.
      toast({ variant: "success", title: draft.trim() ? "Note saved" : "Note removed" });
      setEditing(false);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the note." });
    } finally {
      setSaving(false);
    }
  }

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
            {note && <p className="font-medium">{note}</p>}
            {canEditNote && (
              <Button variant="outline" size="sm" onClick={() => { setDraft(note || noteTemplate(year)); setEditing(true); }}>
                {note ? "Edit note" : "Add note"} for {year}
              </Button>
            )}
          </div>
        </div>

        <Card className="min-w-0">
          <CardHeader><CardTitle className="text-base">Special Holidays</CardTitle></CardHeader>
          <CardContent><MonthTable items={special} year={year} forStaff={forStaff} onlyMonthsWithHolidays /></CardContent>
        </Card>
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Note under the {year} list</DialogTitle>
            <DialogDescription>Shown under the holiday list to everyone. Leave it empty to show no line for {year}.</DialogDescription>
          </DialogHeader>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} maxLength={500} aria-label="Note" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button onClick={() => void saveNote()} loading={saving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
