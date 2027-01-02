"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { LoadButton } from "@/components/shared/LoadButton";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { useToast } from "@/hooks/useToast";
import type { DayCell, RangeRow, UploadResult } from "@/lib/faculty/monthlyUpload";
import { dmy } from "@/lib/utils";
import { filterStaff, inView, StaffFilterRow, type StaffFilters, type StaffView } from "./filters";

// Attendance and leave in one grid: staff as rows, dates as columns. Every working day starts as Present; the office
// changes the days of leave or absence and saves once. Days already recorded are sent only when changed.

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const keyOf = (employeeId: string, date: string) => `${employeeId}|${date}`;
const weekday = (date: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

const CHOICES: { group: string; codes: [code: string, meaning: string][] }[] = [
  { group: "Attendance and Leave", codes: [["P", "Present"], ["CL", "Casual Leave"], ["SL", "Sick Leave"], ["SCL", "Special Casual Leave"], ["OD", "On Duty"], ["EL", "Earned Leave"]] },
  { group: "Half Day Leave", codes: [["CL/2", "Half Day Casual Leave"], ["SL/2", "Half Day Sick Leave"], ["SCL/2", "Half Day Special Casual Leave"], ["OD/2", "Half Day On Duty"], ["EL/2", "Half Day Earned Leave"]] },
  { group: "Not Present", codes: [["A", "Absent"], ["HD", "Half Day Absent"]] },
];

/** What a person's shown days add up to, apart from Present: "CL 2, A 1". */
function awayText(codes: string[]) {
  const count = new Map<string, number>();
  for (const c of codes) if (c && c !== "P") count.set(c, (count.get(c) ?? 0) + 1);
  return [...count].map(([code, n]) => `${code} ${n}`).join(", ");
}

export function MonthGrid({ view, filters, onFilters, uploads, onDirty }: {
  view: StaffView; filters: StaffFilters; onFilters: (f: StaffFilters) => void;
  /** Changes after an Excel upload, so the grid reads again. */
  uploads: number;
  /** Whether there are changes not saved yet, so the page can ask before dropping them. */
  onDirty: (dirty: boolean) => void;
}) {
  const { toast } = useToast();
  const [from, setFrom] = useState(() => `${todayIST().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayIST);
  const [data, setData] = useState<{ dates: string[]; rows: RangeRow[] } | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);
  const { applied, dirty: rangeChanged, load } = useAppliedFilters({ from, to });

  useEffect(() => {
    const { from, to } = applied;
    if (!from || !to) return;
    let stale = false;
    void (async () => {
      setData(null); setError("");
      try {
        const res = await fetch(`/api/college/faculty-monthly-attendance?from=${from}&to=${to}`, { cache: "no-store" });
        const body = (await res.json()) as { dates?: string[]; rows?: RangeRow[]; error?: string };
        if (!res.ok || !body.rows || !body.dates) throw new Error(body.error ?? "Unable to load the staff.");
        if (!stale) setData({ dates: body.dates, rows: body.rows });
      } catch (e) { if (!stale) setError(e instanceof Error ? e.message : "Unable to load the staff."); }
    })();
    return () => { stale = true; };
  }, [applied, reload, uploads]);

  const dates = data?.dates ?? [];
  const people = inView(data?.rows ?? [], view);
  const shown = filterStaff(people, filters);

  const changed = Object.entries(edits).map(([key, code]) => {
    const [employeeId, date] = key.split("|");
    return { employeeId, date, code };
  });
  // Days of the people shown with nothing recorded yet: they are saved as Present.
  const unsaved = shown.flatMap((r) => dates
    .filter((d) => !r.days[d].locked && !r.days[d].code && !edits[keyOf(r.employeeId, d)])
    .map((d) => ({ employeeId: r.employeeId, date: d, code: "P" })));
  const marks = [...changed, ...unsaved];
  const dirty = changed.length > 0;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  /** Choosing what the day already shows removes the change. */
  const set = (employeeId: string, date: string, code: string, before: string) => setEdits((all) => {
    const next = { ...all };
    if (code !== before) next[keyOf(employeeId, date)] = code;
    else delete next[keyOf(employeeId, date)];
    return next;
  });

  async function save() {
    setConfirm(false); setSaving(true); setError(""); setFailed([]);
    try {
      const problems: { employeeId: string; error: string }[] = [];
      for (const month of [...new Set(marks.map((m) => m.date.slice(0, 7)))].sort()) {
        const res = await fetch("/api/college/faculty-monthly-attendance", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ marks: marks.filter((m) => m.date.startsWith(month)) }),
        });
        const body = (await res.json()) as UploadResult & { error?: string };
        if (!res.ok) throw new Error(body.error ?? "Unable to save the attendance.");
        problems.push(...body.failed);
      }
      // What was chosen for someone who could not be saved stays on screen, to correct and save again.
      const refused = new Set(problems.map((p) => p.employeeId));
      setEdits((all) => Object.fromEntries(Object.entries(all).filter(([key]) => refused.has(key.split("|")[0]))));
      setFailed(problems.map((p) => `${p.employeeId}: ${p.error}`));
      if (!problems.length) toast({ variant: "success", title: "Attendance saved." });
      setReload((n) => n + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save the attendance."); }
    finally { setSaving(false); }
  }

  function cellOf(row: RangeRow, date: string, cell: DayCell) {
    if (cell.locked) {
      const holiday = cell.locked === "Not a working day";
      return (
        <span title={cell.locked} className="block text-center text-xs text-muted-foreground">
          <span aria-hidden="true">{holiday ? "H" : "Leave"}</span>
          <span className="sr-only">{cell.locked}</span>
        </span>
      );
    }
    const before = cell.code || "P";
    const edited = edits[keyOf(row.employeeId, date)];
    const value = edited ?? before;
    const state = edited ? "changed, not saved" : cell.code ? "saved" : "not saved";
    const tone = value === "P" ? "bg-background" : value === "A" || value === "HD" ? "bg-destructive/10" : "bg-primary/10";
    const edge = edited ? "border-2 border-primary font-semibold" : cell.code ? "border" : "border border-dashed text-muted-foreground";
    const known = CHOICES.some((g) => g.codes.some(([c]) => c === value));
    return (
      <select
        aria-label={`${row.name}, ${weekday(date)} ${dmy(date)}, ${state}`}
        title={cell.note}
        className={`h-9 w-20 rounded-md px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tone} ${edge}`}
        value={value}
        disabled={saving}
        onChange={(e) => set(row.employeeId, date, e.target.value, before)}
      >
        {!known && <option value={value}>{value}</option>}
        {CHOICES.map((g) => (
          <optgroup key={g.group} label={g.group}>
            {g.codes.map(([code, meaning]) => <option key={code} value={code} title={meaning}>{code}</option>)}
          </optgroup>
        ))}
      </select>
    );
  }

  const away = changed.filter((c) => c.code !== "P").length;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Attendance and Leave</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="from">From Date</Label>
            <Input id="from" type="date" className="w-44" value={from} max={to || todayIST()} disabled={!!changed.length} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">To Date</Label>
            <Input id="to" type="date" className="w-44" value={to} min={from} max={todayIST()} disabled={!!changed.length} onChange={(e) => setTo(e.target.value)} />
          </div>
          {!dirty && <LoadButton dirty={rangeChanged} onClick={load} />}
          {dirty && <p className="text-xs text-muted-foreground">Save or discard your changes to pick other dates.</p>}
        </div>

        <p className="text-muted-foreground">
          Every working day starts as Present. Change only the days of leave or absence, then save. A dashed box is not saved yet. H is a Sunday or holiday. For one day, set From Date and To Date to that day.
        </p>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {CHOICES.flatMap((g) => g.codes).filter(([code]) => !code.endsWith("/2")).map(([code, meaning]) => (
            <div key={code} className="flex gap-1"><dt className="font-semibold text-foreground">{code}</dt><dd>{meaning}</dd></div>
          ))}
          <div className="flex gap-1"><dt className="font-semibold text-foreground">/2</dt><dd>Half day of that leave</dd></div>
        </dl>

        {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={onFilters} />}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!!failed.length && <ul role="alert" className="space-y-1 text-destructive">{failed.map((f) => <li key={f}>{f}</li>)}</ul>}
        {!data && !error && <p role="status" className="text-muted-foreground">Loading...</p>}
        {data && !people.length && <p className="text-muted-foreground">No staff to mark in {view.title}.</p>}
        {!!people.length && !shown.length && <p className="text-muted-foreground">No staff match these filters.</p>}

        {!!shown.length && (
          <div className="max-h-[70vh] overflow-auto rounded-lg border">
            <table className="border-separate border-spacing-0 text-sm">
              <caption className="sr-only">{view.title}: attendance and leave by date</caption>
              <thead>
                <tr className="text-muted-foreground">
                  <th scope="col" className="sticky left-0 top-0 z-20 min-w-56 border-b border-r bg-background p-2 text-left font-medium">Staff Member</th>
                  <th scope="col" className="sticky top-0 z-10 min-w-28 border-b border-r bg-background p-2 text-left font-medium">Leave / Absent</th>
                  {dates.map((d) => (
                    <th key={d} scope="col" className="sticky top-0 z-10 border-b bg-background p-2 text-center font-medium tabular-nums">
                      {`${d.slice(8)}/${d.slice(5, 7)}`}<span className="block text-xs font-normal">{weekday(d)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.employeeId}>
                    <th scope="row" className="sticky left-0 z-10 border-b border-r bg-background p-2 text-left font-normal">
                      {r.name}<span className="block text-xs text-muted-foreground">{r.employeeId}{r.department && ` · ${r.department}`}</span>
                    </th>
                    <td className="border-b border-r p-2 tabular-nums">
                      {awayText(dates.filter((d) => !r.days[d].locked).map((d) => edits[keyOf(r.employeeId, d)] ?? r.days[d].code)) || "-"}
                    </td>
                    {dates.map((d) => <td key={d} className="border-b p-1">{cellOf(r, d, r.days[d])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!!people.length && (
          <div className="flex flex-wrap items-center gap-3">
            <Button loading={saving} disabled={!marks.length} onClick={() => setConfirm(true)}>Save Attendance</Button>
            {!!changed.length && <Button variant="outline" disabled={saving} onClick={() => setEdits({})}>Discard Changes</Button>}
            <p role="status" className="text-muted-foreground">
              {marks.length ? `${changed.length} changed, ${unsaved.length} to be saved as Present.` : "Everything shown is saved."}
            </p>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={confirm}
        onOpenChange={(o) => { if (!o) setConfirm(false); }}
        title="Save this attendance?"
        description={`${unsaved.length} days will be saved as Present and ${changed.length} changed days will be saved, ${away} of them as leave or absence. Leave balances are updated.`}
        confirmLabel="Save"
        onConfirm={() => void save()}
      />
    </Card>
  );
}
