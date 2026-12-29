"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { filterStaff, inView, StaffFilterRow, type StaffFilters, type StaffView } from "./filters";
import { useToast } from "@/hooks/useToast";
import type { DayCell, RangeRow, UploadResult } from "@/lib/faculty/monthlyUpload";
import { isLeaveCode, type RecordMode } from "./leaveEntries";
import { dmy } from "@/lib/utils";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { LoadButton } from "@/components/shared/LoadButton";

// Staff as rows, dates as columns. Each cell is a dropdown; only the cells changed are saved.

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const OPTIONS: Record<RecordMode, string[]> = { attendance: ["P", "A", "HD"], leave: ["CL", "SL", "EL"] };
const keyOf = (employeeId: string, date: string) => `${employeeId}|${date}`;

export function MonthGrid({ mode, view, filters, onFilters, reload, onSaved }: {
  mode: RecordMode; view: StaffView; filters: StaffFilters; onFilters: (f: StaffFilters) => void;
  /** Changes whenever something was saved, here or by the sheet, so the grid reads again. */
  reload: number; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [from, setFrom] = useState(() => `${todayIST().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayIST);
  const [data, setData] = useState<{ dates: string[]; rows: RangeRow[] } | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const leaveMode = mode === "leave";
  const { applied, dirty: rangeChanged, load } = useAppliedFilters({ from, to });

  useEffect(() => {
    const { from, to } = applied;
    if (!from || !to) return;
    let stale = false;
    void (async () => {
      setData(null); setError(""); setEdits({});
      try {
        const res = await fetch(`/api/college/faculty-monthly-attendance?from=${from}&to=${to}`, { cache: "no-store" });
        const body = (await res.json()) as { dates?: string[]; rows?: RangeRow[]; error?: string };
        if (!res.ok || !body.rows || !body.dates) throw new Error(body.error ?? "Unable to load the staff.");
        if (!stale) setData({ dates: body.dates, rows: body.rows });
      } catch (e) { if (!stale) setError(e instanceof Error ? e.message : "Unable to load the staff."); }
    })();
    return () => { stale = true; };
  }, [applied, reload]);

  const dates = data?.dates ?? [];
  const people = inView(data?.rows ?? [], view);
  const shown = filterStaff(people, filters);
  const changes = Object.entries(edits).map(([key, code]) => {
    const [employeeId, date] = key.split("|");
    return { employeeId, date, code };
  });

  /** Choosing what is already recorded removes the change. */
  const set = (employeeId: string, date: string, code: string, before: string) => setEdits((all) => {
    const next = { ...all };
    if (code && code !== before) next[keyOf(employeeId, date)] = code;
    else delete next[keyOf(employeeId, date)];
    return next;
  });

  const fillPresent = () => setEdits((all) => ({
    ...all,
    ...Object.fromEntries(shown.flatMap((r) => dates.filter((d) => !r.days[d].locked && !r.days[d].code && !all[keyOf(r.employeeId, d)]).map((d) => [keyOf(r.employeeId, d), "P"]))),
  }));

  async function save() {
    setSaving(true); setError(""); setFailed([]);
    try {
      const problems: string[] = [];
      for (const month of [...new Set(changes.map((c) => c.date.slice(0, 7)))].sort()) {
        const res = await fetch("/api/college/faculty-monthly-attendance", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ marks: changes.filter((c) => c.date.startsWith(month)) }),
        });
        const body = (await res.json()) as UploadResult & { error?: string };
        if (!res.ok) throw new Error(body.error ?? `Unable to save the ${mode}.`);
        problems.push(...body.failed.map((f) => `${f.employeeId}: ${f.error}`));
      }
      setFailed(problems);
      if (!problems.length) toast({ variant: "success", title: leaveMode ? "Leave saved." : "Attendance saved." });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : `Unable to save the ${mode}.`); }
    finally { setSaving(false); }
  }

  function cellOf(row: RangeRow, date: string, cell: DayCell) {
    if (cell.locked) {
      const holiday = cell.locked === "Not a working day";
      return <span title={cell.locked} className="block text-center text-xs text-muted-foreground">{holiday ? "H" : "Leave"}</span>;
    }
    const edited = edits[keyOf(row.employeeId, date)];
    const value = edited ?? cell.code;
    const label = `${row.name} ${dmy(date)}`;
    const look = `h-8 w-16 rounded-md border bg-background px-1 ${edited ? "border-primary font-semibold" : ""}`;
    // A code the list doesn't offer (On Duty, a half day, a leave on the attendance grid) still shows.
    const extra = value && !OPTIONS[mode].includes(value) && (!leaveMode || isLeaveCode(value)) ? value : "";
    if (!leaveMode) {
      return (
        <select aria-label={label} title={cell.note} className={look} value={value} onChange={(e) => set(row.employeeId, date, e.target.value, cell.code)}>
          {!cell.code && <option value="">-</option>}
          {extra && <option value={extra}>{extra}</option>}
          {OPTIONS.attendance.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      );
    }
    // Blank on a recorded leave cancels it (Present); otherwise the day stays as it was.
    return (
      <select aria-label={label} title={cell.note} className={look} value={isLeaveCode(value) ? value : ""} onChange={(e) => set(row.employeeId, date, e.target.value || (isLeaveCode(cell.code) ? "P" : ""), cell.code)}>
        <option value="">{cell.code === "A" || cell.code === "HD" ? cell.code : "-"}</option>
        {extra && <option value={extra}>{extra}</option>}
        {OPTIONS.leave.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    );
  }

  const dirty = changes.length > 0;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{leaveMode ? "Leave" : "Attendance"} by Date</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="from">From Date</Label>
            <Input id="from" type="date" className="w-44" value={from} max={to || todayIST()} disabled={dirty} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">To Date</Label>
            <Input id="to" type="date" className="w-44" value={to} min={from} max={todayIST()} disabled={dirty} onChange={(e) => setTo(e.target.value)} />
          </div>
          {!dirty && <LoadButton dirty={rangeChanged} onClick={load} />}
          {!leaveMode && <Button variant="outline" disabled={!shown.length} onClick={fillPresent}>Fill Blank Days With Present</Button>}
        </div>

        {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={onFilters} />}
        {error && <p className="text-destructive">{error}</p>}
        {!!failed.length && <ul className="space-y-1 text-destructive">{failed.map((f) => <li key={f}>{f}</li>)}</ul>}
        {!data && !error && <p className="text-muted-foreground">Loading...</p>}
        {data && !people.length && <p className="text-muted-foreground">No staff to mark in {view.title}.</p>}

        {!!shown.length && (
          <div className="max-h-[70vh] overflow-auto rounded-lg border">
            <table className="border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="sticky left-0 top-0 z-20 min-w-56 border-b border-r bg-background p-2 text-left font-medium">Staff Member</th>
                  {dates.map((d) => <th key={d} className="sticky top-0 z-10 border-b bg-background p-2 text-center font-medium">{`${d.slice(8)}/${d.slice(5, 7)}`}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.employeeId}>
                    <th scope="row" className="sticky left-0 z-10 border-b border-r bg-background p-2 text-left font-normal">
                      {r.name}<span className="block text-xs text-muted-foreground">{r.employeeId}{r.department && ` · ${r.department}`}</span>
                    </th>
                    {dates.map((d) => <td key={d} className="border-b p-1">{cellOf(r, d, r.days[d])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!!shown.length && (
          <div className="flex flex-wrap items-center gap-3">
            <Button loading={saving} disabled={!dirty} onClick={() => void save()}>Save {leaveMode ? "Leave" : "Attendance"}</Button>
            {dirty && <Button variant="outline" disabled={saving} onClick={() => setEdits({})}>Discard Changes</Button>}
            <p className="text-muted-foreground">{changes.length} changed.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
